'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const routeName = /^Agent-[A-Z][A-Za-z0-9]*(?:-[A-Z][A-Za-z0-9]*)*$/;
const threadID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const noncePattern = /^dt-[0-9a-f]{32}$/;

function filenameOfLedger() {
  return process.env.DREAMTEAMER_AGENT_REGISTRY ||
    path.join(os.homedir(), '.config', 'dreamteamer', 'workspace-agent-routes.json');
}

function ledger() {
  const filename = filenameOfLedger();
  const stat = fs.lstatSync(filename);
  if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) {
    throw new Error('Workspace Agent registry must be a private regular file owned by the local operator.');
  }
  if (stat.size > 65536) throw new Error('Workspace Agent registry is unexpectedly large.');
  const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.routes)) throw new Error('Invalid Workspace Agent registry.');
  const seen = { names: new Set(), threads: new Set(), roots: new Set() };
  for (const record of data.routes) {
    const { name, threadId, workspaceRoot } = record ?? {};
    if (!routeName.test(name ?? '') || !threadID.test(threadId ?? '') ||
        typeof workspaceRoot !== 'string' || !path.isAbsolute(workspaceRoot) ||
        path.normalize(workspaceRoot) !== workspaceRoot ||
        seen.names.has(name) || seen.threads.has(threadId) || seen.roots.has(workspaceRoot)) {
      throw new Error('Workspace Agent routes must have unique names, thread IDs, and canonical workspace roots.');
    }
    seen.names.add(name);
    seen.threads.add(threadId);
    seen.roots.add(workspaceRoot);
  }
  return data.routes;
}

function routeFor(name) {
  if (!routeName.test(name ?? '')) throw new Error('Use an exact registered Agent-<Name>.');
  const found = ledger().find((row) => row.name === name);
  if (!found) throw new Error('No registered Workspace Agent route. Do not create or guess a fallback.');
  const { threadId, workspaceRoot } = found;
  return { name, threadId, workspaceRoot };
}

function validateWorkspace(workspaceRoot) {
  if (fs.realpathSync(workspaceRoot) !== workspaceRoot) throw new Error('Registered workspace root is not canonical.');
  if (!fs.statSync(path.join(workspaceRoot, 'AGENTS.md')).isFile()) throw new Error('Registered workspace has no compiled AGENTS.md.');
  const manifest = JSON.parse(fs.readFileSync(path.join(workspaceRoot, 'package.json'), 'utf8'));
  if (!manifest.dreamteamer || typeof manifest.dreamteamer !== 'object') throw new Error('Registered path is not a Dreamteamer workspace.');
}

function register(name, workspaceRoot, threadId) {
  if (!routeName.test(name ?? '') || !threadID.test(threadId ?? '') ||
      typeof workspaceRoot !== 'string' || !path.isAbsolute(workspaceRoot)) {
    throw new Error('Provide an exact Agent-<Name>, verified canonical workspace root and verified thread UUID.');
  }
  validateWorkspace(workspaceRoot);
  const filename = filenameOfLedger();
  // Cooperative lock: never clobber an existing writer or automatically break a stale lock.
  const lock = filename + '.lock';
  const fd = fs.openSync(lock, 'wx', 0o600);
  const temporary = filename + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try {
    const routes = ledger();
    if (routes.some((r) => r.name === name && r.workspaceRoot === workspaceRoot && r.threadId === threadId)) {
      return { state: 'already-registered', name };
    }
    if (routes.some((r) => r.name === name || r.workspaceRoot === workspaceRoot || r.threadId === threadId)) {
      throw new Error('An existing route, workspace, or thread conflicts. Never replace registration implicitly.');
    }
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, routes: [...routes, { name, workspaceRoot, threadId }] }, null, 2)
      + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, filename);
    return { state: 'registered', name };
  } finally {
    fs.rmSync(temporary, { force: true });
    fs.closeSync(fd);
    fs.rmSync(lock);
  }
}

function begin(name, explicitWorkspace) {
  const route = routeFor(name);
  const current = fs.realpathSync(process.cwd());
  if (current !== route.workspaceRoot && !explicitWorkspace) {
    throw new Error('Different workspace. Confirm the operator named the intended target, then pass its exact canonical workspace root.');
  }
  if (explicitWorkspace && explicitWorkspace !== route.workspaceRoot) throw new Error('Workspace target does not match registered route.');
  validateWorkspace(route.workspaceRoot);
  const nonce = 'dt-' + crypto.randomBytes(16).toString('hex');
  return { ...route, nonce, replyMarker: name + ' ' + nonce };
}

function evidence({ request, admission, read }) {
  const route = routeFor(request?.name);
  if (request.threadId !== route.threadId || request.workspaceRoot !== route.workspaceRoot ||
      !noncePattern.test(request.nonce ?? '')) throw new Error('Routing envelope does not match the registered Workspace Agent.');
  if (admission?.threadId !== route.threadId || typeof admission.turnId !== 'string' ||
      !admission.turnId || !['started', 'steered', 'queued'].includes(admission.admissionOutcome)) {
    return { state: 'not-admitted' };
  }
  const hasMatchingRead = read?.threadId === route.threadId && Array.isArray(read.items);
  const turnStatus = hasMatchingRead && read.latestTurn?.id === admission.turnId &&
    typeof read.latestTurn.status === 'string' ? read.latestTurn.status : null;
  const terminalVerified = turnStatus === 'completed' && read.latestTurn.error == null;
  const observed = { state: 'admitted', turnId: admission.turnId, turnStatus, terminalVerified };
  if (!hasMatchingRead) return observed;
  const marker = route.name + ' ' + request.nonce;
  const answer = read.items.find((item) => item.role === 'assistant' && item.turnId === admission.turnId &&
    typeof item.id === 'string' && item.id && item.truncated === false && typeof item.text === 'string' &&
    item.text.split(/\r?\n/, 1)[0] === marker && item.text.trim().length > marker.length);
  return answer ? { ...observed, state: 'reply-observed', assistantMessageId: answer.id } : observed;
}

function readInput(limit) {
  const buffer = Buffer.alloc(limit + 1);
  let count = 0;
  while (count <= limit) {
    const size = fs.readSync(0, buffer, count, buffer.length - count, null);
    if (!size) break;
    count += size;
  }
  if (!count || count > limit) throw new Error('Provide one bounded evidence envelope on stdin.');
  return JSON.parse(buffer.subarray(0, count).toString('utf8'));
}

if (require.main === module) {
  try {
    const [verb, name, root, id, ...extra] = process.argv.slice(2);
    if (extra.length) throw new Error('Unexpected arguments.');
    const result = verb === 'begin' && !id ? begin(name, root) :
      verb === 'register' ? register(name, root, id) :
      verb === 'evidence' && !name ? evidence(readInput(512 * 1024)) : null;
    if (!result) throw new Error('Usage: begin Agent-<Name> [explicit-canonical-workspace-root] | register Agent-<Name> <verified-root> <verified-thread-id> | evidence < receipt.json');
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    // Do not echo JSON parser source snippets containing private payloads.
    process.stderr.write((error instanceof SyntaxError ? 'Malformed workspace route or evidence JSON.' :
      error.code === 'ENOENT' ? 'Required private route registry or workspace file is unavailable.' : error.message) + '\n');
    process.exitCode = 1;
  }
}

module.exports = { begin, evidence, register };
