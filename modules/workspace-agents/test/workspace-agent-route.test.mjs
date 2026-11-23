import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('route and evidence: exact workspace, stable thread, no false replies', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dt-agent-test-')));
  try {
    const roots = ['alpha', 'beta', 'gamma'].map((name) => path.join(base, name));
    for (const root of roots) {
      fs.mkdirSync(root);
      fs.writeFileSync(path.join(root, 'package.json'), '{"dreamteamer":{"workspace_module":"fixture"}}');
      fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Fixture');
    }
    const routes = [
      { name: 'Agent-Alpha', workspaceRoot: roots[0], threadId: '6ef5c408-1797-4942-80d8-0c7eee12a079' },
      { name: 'Agent-Beta', workspaceRoot: roots[1], threadId: 'cf197426-ba39-4569-a310-3ec06a4e552c' }
    ];
    const ledger = path.join(base, 'ledger.json');
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, routes }), { mode: 0o600 });
    const helper = fileURLToPath(new URL('../skills/summoning-workspace-agents/bin/workspace-agent-route.cjs', import.meta.url));
    const run = (args, input) => spawnSync(process.execPath, [helper, ...args], {
      cwd: roots[0], encoding: 'utf8', input: input && JSON.stringify(input),
      env: { ...process.env, DREAMTEAMER_AGENT_REGISTRY: ledger }
    });
    const parsed = (result) => {
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const request = parsed(run(['begin', 'Agent-Alpha']));
    const next = parsed(run(['begin', 'Agent-Alpha']));
    assert.equal(request.threadId, next.threadId);
    assert.notEqual(request.nonce, next.nonce);
    assert.notEqual(run(['begin', 'Agent-Alph']).status, 0);
    assert.notEqual(run(['begin', 'Agent-Beta']).status, 0);
    assert.notEqual(run(['begin', 'Agent-Beta', roots[0]]).status, 0);
    assert.equal(parsed(run(['begin', 'Agent-Beta', roots[1]])).threadId, routes[1].threadId);

    const admission = { threadId: request.threadId, turnId: 'turn-a', admissionOutcome: 'started' };
    const collect = (read, receipt = admission) => parsed(run(['evidence'], { request, admission: receipt, read }));
    assert.equal(collect().state, 'admitted');
    assert.equal(collect(undefined, { ...admission, threadId: routes[1].threadId }).state, 'not-admitted');
    const verified = { id: 'message-a', role: 'assistant', turnId: admission.turnId, truncated: false,
      text: request.replyMarker + '\nFixture reply. This text is not echoed by the helper.' };
    const read = { threadId: request.threadId, latestTurn: { id: admission.turnId, status: 'completed', error: null }, items: [verified] };
    assert.deepEqual(collect(read), {
      state: 'reply-observed', turnId: admission.turnId, assistantMessageId: verified.id,
      terminalVerified: true, turnStatus: 'completed'
    });
    // A provider-visible message (even a plausible interim marker) never proves terminal status.
    const interim = collect({ ...read, latestTurn: { ...read.latestTurn, status: 'inProgress' } });
    assert.equal(interim.state, 'reply-observed');
    assert.equal(interim.terminalVerified, false);
    assert.equal(interim.turnStatus, 'inProgress');
    assert.equal(collect({ ...read, latestTurn: { ...read.latestTurn, id: 'unrelated-turn' } }).terminalVerified, false);
    assert.equal(collect({ ...read, latestTurn: { ...read.latestTurn, error: 'failed' } }).terminalVerified, false);
    for (const decoy of [
      { ...read, threadId: routes[1].threadId },
      { ...read, items: [{ ...verified, role: 'user' }] },
      { ...read, items: [{ ...verified, turnId: 'turn-b' }] },
      { ...read, items: [{ ...verified, truncated: true }] },
      { ...read, items: [{ ...verified, text: 'Quoting: ' + verified.text }] },
      { ...read, items: [{ ...verified, text: request.replyMarker }] }
    ]) assert.equal(collect(decoy).state, 'admitted');

    const registration = ['register', 'Agent-Gamma', roots[2], '5133f264-8986-401c-96cf-e663d47140d5'];
    assert.equal(parsed(run(registration)).state, 'registered');
    assert.equal(parsed(run(registration)).state, 'already-registered');
    assert.equal(parsed(run(['begin', 'Agent-Gamma', roots[2]])).threadId, registration[3]);
    assert.equal(fs.statSync(ledger).mode & 0o777, 0o600);
    assert.notEqual(run(['register', 'Agent-Gamma', roots[1], registration[3]]).status, 0);
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, routes: [...routes, { ...routes[0], name: 'Agent-Duplicate' }] }));
    assert.notEqual(run(['begin', 'Agent-Alpha']).status, 0);
    fs.chmodSync(ledger, 0o644);
    assert.match(run(['begin', 'Agent-Alpha']).stderr, /private regular file/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
