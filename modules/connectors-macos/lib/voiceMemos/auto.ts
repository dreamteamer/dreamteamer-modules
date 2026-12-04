// The switch, per Mac (spec 12): `auto on`, `auto off`, `auto status`, and the agent's tick.
//
// `auto on` is a person's act: it runs only with a terminal on stdin and stdout and after the typed word `ON` (or
// `TAKE OVER`). The gate stops a slip, not a program that means to pass it: under `script`, with the word piped in,
// it passes (measured by the design review; a test pins it). It refuses, naming the fix, off a Mac, on a HOME that is
// not the user database's home, with no helper placed or another one, when the last read here was not `ok`, when the
// folder setting is a name the helper refuses (a control character, or not 1 to 255 characters) or the last read found
// no such folder, when another workspace here holds an overlapping folder (`*` overlaps every folder), when another
// Mac holds intake, and when the `node` that runs it lives where the agent would meet a consent prompt (~/Documents
// and the like). The folder it reads is recorded in auto.json (the agent cannot read .env, spec 23.4): a later edit of
// the setting reaches the agent only through `auto on` again, and until then the step, `auto status`, `setup` and the
// doctor print the mismatch line. The personal marker likewise (VOICE_MEMOS_PERSONAL_MARKER, process then .env).
// Then: the agent's code into C/app/<version>/, auto.json, the intake file and intake-seen.json, the baseline (a run
// of the engine), the plist under ~/Library/LaunchAgents, and `launchctl bootstrap`.
//
// The tick (12.3) reads only C: auto.json, intake-seen.json, tick.json, machine-id. It starts the helper (through
// the engine) only when this Mac holds intake as far as the last step saw, the last list was not refused or failed
// in the last 30 minutes, the spool is not full, and something it can see changed: the store folder's mtime, a
// counted memo's settle instant, or an hour since the last list (where `stat` of the folder is refused, at most once
// every 10 minutes). A memo settling within three minutes is come back for in the same tick. A run that meets the
// Mac's lock held (another workspace's run, a step filing) lists nothing: the tick leaves the store's mtime unseen,
// so a later tick still starts the helper for it, and comes back itself once a minute while the lock is held, so the memo
// that fired it still reaches the spool within a minute of the lock's release when no further change fires the
// watch; it gives up 30 minutes after its first busy run, and the hourly tick is the net for a longer hold.
//
// This file imports only node: builtins and lib/voiceMemos/ (the agent's installed copy carries this folder).
// Nothing here prints a title.
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  C,
  home as homeOf,
  homeMismatch,
  launchAgents,
  layout,
  storeFolder,
  workspaceFiles,
  workspaceKey,
} from "./paths.ts"
import { folderHolder, pinnedSha256, placedHelper, runCopy, type Claims, type RunNote } from "./engine.ts"
import {
  chosenFolder,
  describeFolder,
  folderMismatch,
  validFolderName,
  FOLDER_SETTING,
  MAX_FOLDER_NAME,
  STAR_FOLDER_LINE,
} from "./folder.ts"
import { INTAKE_FILE, readIntake, readSeen, whoHolds, writeIntake, writeSeen } from "./intake.ts"
import {
  ensureMachineId,
  macName,
  machineState,
  readHardwareId,
  hardwareModel,
  type HardwareReader,
} from "./machine.ts"
import { markerMismatch, markerOrNull, personalMarker } from "./personal.ts"
import { findLegacy } from "./legacy.ts"
import type { Launcher } from "./launcher.ts"
import { errorLine } from "./errors.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

export const AGENT_LABEL_PREFIX = "dev.dreamteamer.voice-memos-auto."
export const AGENT_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"
/** The tick's waits (12.3). */
export const REFUSED_WAIT_MS = 30 * 60_000
export const NO_STAT_WAIT_MS = 10 * 60_000
export const NET_MS = 60 * 60_000
export const SETTLE_LOOK_MS = 3 * 60_000
export const SETTLE_MARGIN_MS = 5_000
/**
 * A tick that meets the Mac's lock held comes back this often, for as long as the lock stays held, and gives up
 * BUSY_LIMIT_MS after its first busy run (12.3, line 1): a tick process never lives past that, plus one settle wait.
 * A holder that dies leaves its lock stale within the lock's own 3 minutes, and the next return takes it over.
 */
export const BUSY_RETRY_MS = 60_000
export const BUSY_LIMIT_MS = 30 * 60_000
export const SPOOL_MAX_ITEMS = 200
export const SPOOL_MAX_BYTES = 2 * 1024 ** 3
/** Where an agent's `node` would meet a consent prompt (spec 3), under the home. */
export const CONSENT_FOLDERS = [
  "Documents",
  "Desktop",
  "Downloads",
  path.join("Library", "Mobile Documents"),
  path.join("Library", "CloudStorage"),
]

export const agentLabel = (key: string) => `${AGENT_LABEL_PREFIX}${key}`
export const agentPlistFile = (key: string, h: string) => path.join(launchAgents(h), `${agentLabel(key)}.plist`)
export const appDir = (version: string, h: string) => path.join(C(h), "app", version)

// ── small tools ────────────────────────────────────────────────────────────────────────────────────

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

function writeWhole(file: string, text: string, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const part = `${file}.part`
  fs.writeFileSync(part, text, { mode })
  fs.renameSync(part, file)
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep)
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** What `auto on` wrote for the tick: the folder, the marker, the package version, the node, the workspace's name. */
export interface AutoState {
  on: boolean
  folder: string
  marker: string
  version: string
  node: string
  workspace: string | null
  since?: string
  until?: string
}

export const readAuto = (key: string, h: string): AutoState | null => {
  const a = readJSON<Partial<AutoState> | null>(workspaceFiles(key, h).auto, null)
  return a && typeof a.folder === "string" ? (a as AutoState) : null
}

// ── the agent's plist (12.2) ───────────────────────────────────────────────────────────────────────

export function agentPlist({
  key,
  node,
  version,
  h,
}: {
  key: string
  node: string
  version: string
  h: string
}): string {
  const s = (v: string) => `<string>${xml(v)}</string>`
  const log = workspaceFiles(key, h).log
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `\t<key>Label</key>${s(agentLabel(key))}`,
    `\t<key>ProgramArguments</key><array>${[node, path.join(appDir(version, h), "tick.js"), "--workspace-key", key].map(s).join("")}</array>`,
    `\t<key>WatchPaths</key><array>${s(storeFolder(h))}</array>`,
    "\t<key>StartInterval</key><integer>3600</integer>",
    "\t<key>ThrottleInterval</key><integer>60</integer>",
    "\t<key>RunAtLoad</key><true/>",
    `\t<key>ProcessType</key>${s("Background")}`,
    "\t<key>LowPriorityIO</key><true/>",
    `\t<key>StandardOutPath</key>${s(log)}`,
    `\t<key>StandardErrorPath</key>${s(log)}`,
    `\t<key>EnvironmentVariables</key><dict><key>PATH</key>${s(AGENT_PATH)}</dict>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n")
}

// ── the agent's code, installed (12.1) ─────────────────────────────────────────────────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** The package's own folder: up from this file to the package.json named @dreamteamer/connectors-macos. */
function packageRoot(): string | null {
  let d = HERE
  for (let i = 0; i < 6; i++) {
    const pkg = readJSON<{ name?: unknown } | null>(path.join(d, "package.json"), null)
    if (pkg?.name === "@dreamteamer/connectors-macos") return d
    d = path.dirname(d)
  }
  return null
}

/** The package's version (auto.json, C/app/<version>/). */
export function packageVersion(): string {
  const root = packageRoot()
  const v = root ? readJSON<{ version?: unknown }>(path.join(root, "package.json"), {}).version : null
  return typeof v === "string" ? v : "0.0.0"
}

/** The compiled agent: dist/lib/voiceMemos/*.js and dist/bin/voice-memos-tick.js of this package; null when unbuilt. */
export function builtAgent(): { lib: string; tick: string; lock: string | null } | null {
  const root = packageRoot()
  const dist = HERE.endsWith(path.join("dist", "lib", "voiceMemos"))
    ? path.dirname(path.dirname(HERE))
    : root
      ? path.join(root, "dist")
      : null
  if (!dist) return null
  const lib = path.join(dist, "lib", "voiceMemos")
  const tick = path.join(dist, "bin", "voice-memos-tick.js")
  if (!fs.existsSync(path.join(lib, "engine.js")) || !fs.existsSync(tick)) return null
  const lock = root ? path.join(root, "helper", "helper.lock.json") : null
  return { lib, tick, lock: lock && fs.existsSync(lock) ? lock : null }
}

/**
 * C/app/<version>/: lib/voiceMemos/*.js, bin/voice-memos-tick.js, helper.lock.json, a package.json that makes them
 * modules, and tick.js, the entry the plist names. Written into a folder beside, then renamed into place.
 */
export function installAgent(version: string, h: string): string {
  const built = builtAgent()
  if (!built) throw new Error("the package is not built (dist/lib/voiceMemos is missing): npm run build")
  const dir = appDir(version, h)
  const next = `${dir}.part`
  fs.rmSync(next, { recursive: true, force: true })
  fs.mkdirSync(path.join(next, "lib", "voiceMemos"), { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.join(next, "bin"), { recursive: true, mode: 0o700 })
  for (const f of fs.readdirSync(built.lib))
    if (f.endsWith(".js")) fs.copyFileSync(path.join(built.lib, f), path.join(next, "lib", "voiceMemos", f))
  fs.copyFileSync(built.tick, path.join(next, "bin", "voice-memos-tick.js"))
  if (built.lock) fs.copyFileSync(built.lock, path.join(next, "helper.lock.json"))
  fs.writeFileSync(path.join(next, "package.json"), JSON.stringify({ type: "module", private: true }) + "\n")
  fs.writeFileSync(
    path.join(next, "tick.js"),
    [
      "// The agent's entry (spec 12.2): node <this> --workspace-key <key>. Written by `npx dt-voice-memos auto on`.",
      'import { tickMain } from "./bin/voice-memos-tick.js"',
      "process.exitCode = await tickMain(process.argv.slice(2))",
      "",
    ].join("\n")
  )
  fs.rmSync(dir, { recursive: true, force: true })
  fs.renameSync(next, dir)
  return dir
}

// ── launchctl, by name from PATH (as the helper's launcher) ────────────────────────────────────────

function launchctl(args: string[], env: Env) {
  return spawnSync("launchctl", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
    env: env as NodeJS.ProcessEnv,
  })
}

// ── auto on (12.1) ─────────────────────────────────────────────────────────────────────────────────

export interface AutoOptions {
  /** the workspace root */
  root: string
  home?: string
  env?: Env
  platform?: string
  /** whether stdin and stdout are a terminal; process.stdin/stdout by default */
  tty?: { in: boolean; out: boolean }
  /** asks the typed word; reads a line from stdin by default */
  ask?: (prompt: string) => Promise<string | null>
  out?: Sink
  err?: Sink
  takeOver?: boolean
  name?: string
  /** the baseline run's launcher (a test's stand-in); the placed helper through launchd by default */
  launcher?: Launcher
  pinned?: string | null
  hardware?: HardwareReader
  model?: () => string
  /** the node the agent will run (process.execPath) */
  node?: string
  /** the user database's home (os.userInfo().homedir) */
  userHome?: () => string
  uid?: number
  now?: () => number
  version?: string
}

/** Read one line from stdin, after a prompt on stdout. */
async function askLine(prompt: string): Promise<string | null> {
  process.stdout.write(prompt)
  const rl = readline.createInterface({ input: process.stdin, terminal: false })
  try {
    for await (const line of rl) return line
    return null
  } finally {
    rl.close()
  }
}

const PERSON =
  "this is a person's act: run it yourself, in a terminal of your own (a session never runs it); nothing was changed"

export async function autoOn(o: AutoOptions): Promise<number> {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const err = o.err ?? process.stderr
  const now = o.now ?? Date.now
  const platform = o.platform ?? process.platform
  const word = o.takeOver ? "TAKE OVER" : "ON"
  const refuse = (code: number, why: string) => {
    err.write(`auto on: ${why}; nothing was changed\n`)
    return code
  }

  if (platform !== "darwin") return refuse(2, "not a Mac: Apple Voice Memos are copied on macOS only")
  const tty = o.tty ?? { in: !!process.stdin.isTTY, out: !!process.stdout.isTTY }
  if (!tty.in || !tty.out) {
    err.write(`auto on: no terminal on stdin and stdout: ${PERSON}\n`)
    return 1
  }
  const h = o.home ?? homeOf(env)
  const mismatch = homeMismatch(env, o.userHome)
  if (mismatch)
    return refuse(
      2,
      `HOME (${mismatch.home}) is not your account's home (${mismatch.user}), so this command and the helper would work in two different folders; run it with HOME set to ${mismatch.user}`
    )
  const node = o.node ?? process.execPath
  const nodeReal = real(node)
  const consent = CONSENT_FOLDERS.map(f => real(path.join(h, f))).find(f => inside(nodeReal, f))
  if (consent)
    return refuse(
      2,
      `the node that runs this (${node}) lives under ${consent}, where the agent would meet a consent prompt; install node elsewhere (Homebrew's /opt/homebrew/bin/node, or the installer's /usr/local/bin/node) and run it with that one`
    )
  const pinned = o.pinned === undefined ? pinnedSha256() : o.pinned
  const placed = placedHelper(h, pinned)
  if (placed !== "ok")
    return refuse(
      4,
      `the Voice Memos helper is ${placed === "missing" ? "not placed on this Mac" : "not the one this package pins"} (${layout(h).helper}); a person sets it up first: npx dt-voice-memos setup`
    )
  const root = o.root
  const key = workspaceKey(root)
  const files = workspaceFiles(key, h)
  const folder = chosenFolder({ env, root })
  if (!validFolderName(folder))
    return refuse(
      5,
      `${FOLDER_SETTING} is not a folder name the helper takes (1 to ${MAX_FOLDER_NAME} characters, no control character)`
    )
  let marker: string
  try {
    marker = personalMarker(env, root)
  } catch (e) {
    return refuse(2, (e as Error).message)
  }
  const read = readIntake(root)
  if (read.state === "unreadable") return refuse(7, `${INTAKE_FILE} cannot be read (${read.reason})`)
  const hardware = o.hardware ?? readHardwareId
  const machine = machineState(h, hardware)
  const who = whoHolds(read, machine)
  if (who.foreign && who.holder && !o.takeOver)
    return refuse(
      6,
      `this Mac's state came from another Mac (a migration or a restore), and the intake file names ${who.holder.name}; either a person switches it off on that Mac (npx dt-voice-memos auto off), or takes intake over here: npx dt-voice-memos auto on --take-over`
    )
  if (who.holds === "other" && !o.takeOver)
    return refuse(
      6,
      `intake is held by ${who.holder?.name ?? "another Mac"} since ${who.holder?.since || "an earlier day"}; either a person switches it off on that Mac (npx dt-voice-memos auto off), or, when that Mac is gone, takes it over here: npx dt-voice-memos auto on --take-over`
    )

  // A Mac that takes intake over from a Mac gone, lost or wiped cannot make the first read with the step: while the
  // intake file names the other Mac (or this Mac's state came from another), the step reads nothing (line 3). Its
  // first read is the baseline run below, and a refused read there switches nothing on (test-stage finding: the
  // take-over was a dead end on a new Mac).
  const readsHere = !(o.takeOver && (who.holds === "other" || who.foreign))
  const last = readJSON<{ outcome?: unknown; instant?: unknown; folder?: unknown } | null>(files.lastRun, null)
  if (last?.outcome === "no-folder" && last.folder === folder)
    return refuse(
      5,
      `the last read here found no Voice Memos folder named ${JSON.stringify(folder)}; set ${FOLDER_SETTING} to a folder's name, then: dt run @dreamteamer/connectors-macos voice-memos-step --dry-run`
    )
  if (readsHere && last?.outcome !== "ok")
    return refuse(
      3,
      `the last read of the Voice Memos store on this Mac was not ok (${last ? String(last.outcome) : "none yet"}); a person grants the helper Full Disk Access and runs the first read: dt run @dreamteamer/connectors-macos voice-memos-step --dry-run`
    )
  const held = folderHolder(readJSON<Claims>(layout(h).folders, {}), folder, key)
  if (held)
    return refuse(
      6,
      `the Voice Memos folder ${describeFolder(folder)} overlaps one held by the workspace ${held.name ?? held.key} on this Mac; a person frees it, in that workspace: npx dt-voice-memos folder release`
    )

  // the typed word
  const said = await (o.ask ?? askLine)(`Type ${word} to switch automatic Voice Memos intake on here: `)
  if ((said ?? "").trim() !== word) {
    err.write(`auto on: the word was not ${word}; nothing was changed\n`)
    return 1
  }

  // this Mac's id: a new one when the state under C came from another Mac (11.1)
  const mac = ensureMachineId(h, hardware, { renew: true })
  const name = o.name?.trim() || macName(mac.id, (o.model ?? hardwareModel)())
  const version = o.version ?? packageVersion()

  // the baseline (9.4), before the agent can tick: every settled id the folder holds now, written only when this Mac
  // newly takes intake (the first auto on after another Mac held intake or with no baseline here, after auto off,
  // --take-over, or another Mac held it). Run again on the
  // holder (an updated package, a changed folder) it keeps the baseline, widened through 23.4 for a wider folder, so
  // a memo the agent had not copied yet is still copied (line 27).
  const holdsAlready = readAuto(key, h)?.on === true && who.holds === "this" && !who.foreign && !o.takeOver
  // A Mac whose own step has copied this workspace by hand (it has a baseline) while no Mac ever held intake (no
  // holder, no previous one) keeps its baseline too: no other Mac's filing is to be left out, and a new baseline would
  // hold a settled memo its step had not copied yet, which no Mac would then file (test-stage finding).
  const neverHeld =
    who.holds === "none" &&
    !who.foreign &&
    !o.takeOver &&
    !(read.state === "ok" && read.intake.previous) &&
    fs.existsSync(files.baseline)
  const baseline: RunNote = await runCopy({
    workspace: root,
    role: "manual",
    rebaseline: !holdsAlready && !neverHeld,
    home: h,
    env,
    now,
    launcher: o.launcher,
    pinned,
    legacyList: findLegacy({ env, root, home: h }).lists.map(f => f.path),
    folder,
    marker,
  })
  if (baseline.outcome !== "ok") {
    err.write(
      `auto on: the read that takes the baseline did not succeed (${baseline.outcome}${baseline.reason ? `: ${baseline.reason}` : ""}); nothing was switched on\n`
    )
    if (baseline.outcome === "refused")
      err.write(
        `auto on: the helper's read was refused, most often because its Full Disk Access grant is missing: a person grants it to ${layout(h).helper} and to nothing else, then runs auto on${o.takeOver ? " --take-over" : ""} again\n`
      )
    return baseline.outcome === "folder-held"
      ? 6
      : baseline.outcome === "busy"
        ? 1
        : baseline.outcome === "no-folder"
          ? 5
          : 3
  }

  // the agent's code, its state, the intake file, the plist, launchd
  const dir = installAgent(version, h)
  const state: AutoState = {
    on: true,
    folder,
    marker,
    version,
    node,
    workspace: readJSON<{ name?: unknown }>(path.join(root, "package.json"), {}).name as string | null,
    since: new Date(now()).toISOString(),
  }
  writeWhole(files.auto, JSON.stringify(state, null, 2) + "\n")
  writeIntake(root, { mac: mac.id, name }, "taken over", { now })
  writeSeen(key, readIntake(root), h, now)
  const plist = agentPlistFile(key, h)
  const label = agentLabel(key)
  const uid = o.uid ?? process.getuid?.() ?? 0
  launchctl(["bootout", `gui/${uid}/${label}`], env) // run again on the holder: refresh
  writeWhole(plist, agentPlist({ key, node, version, h }), 0o644)
  const boot = launchctl(["bootstrap", `gui/${uid}`, plist], env)
  if (boot.status !== 0) {
    err.write(
      `auto on: launchctl could not load the agent (exit ${boot.status}); the files are written, the agent is not running. Run auto on again, or auto off to take them away.\n`
    )
    return 1
  }
  out.write(
    [
      `automatic Voice Memos intake is on here, for ${describeFolder(folder)} of this workspace: memos reach this Mac's spool on their own, and /process-new-meetings files them.`,
      `the agent reads ${describeFolder(folder)} until auto on runs again: a later change of ${FOLDER_SETTING} reaches it only that way.`,
      `this Mac holds intake as ${JSON.stringify(name)}${who.holds === "other" ? ` (taken over from ${who.holder?.name ?? "another Mac"})` : ""}; the agent runs ${path.join(dir, "tick.js")}.`,
      `macOS shows a notice that a background item was added: it must stay on in System Settings → General → Login Items.`,
      `commit and push the intake file so your other Macs see it: git add ${INTAKE_FILE} && git commit -m "Voice Memos intake on ${name}" && git push`,
      "",
    ].join("\n")
  )
  return 0
}

// ── auto off (12.4) ────────────────────────────────────────────────────────────────────────────────

/** Whether another workspace's agent on this Mac is on (its auto.json), so C/app stays for it. */
function otherAgentsOn(key: string, h: string): boolean {
  const state = layout(h).state
  let names: string[] = []
  try {
    names = fs.readdirSync(state)
  } catch {
    return false
  }
  return names.some(n => /^[0-9a-f]{12}$/.test(n) && n !== key && readAuto(n, h)?.on === true)
}

export async function autoOff(o: AutoOptions): Promise<number> {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const now = o.now ?? Date.now
  if ((o.platform ?? process.platform) !== "darwin") {
    ;(o.err ?? process.stderr).write("auto off: not a Mac; nothing to switch off\n")
    return 2
  }
  const h = o.home ?? homeOf(env)
  const key = workspaceKey(o.root)
  const files = workspaceFiles(key, h)
  const label = agentLabel(key)
  const uid = o.uid ?? process.getuid?.() ?? 0
  launchctl(["bootout", `gui/${uid}/${label}`], env)
  fs.rmSync(agentPlistFile(key, h), { force: true })
  if (!otherAgentsOn(key, h)) fs.rmSync(path.join(C(h), "app"), { recursive: true, force: true })
  // the lock of a tick it stopped: stale by pid at once, removed here
  const owner = readJSON<{ role?: unknown; key?: unknown; pid?: unknown } | null>(
    path.join(layout(h).lock, "owner.json"),
    null
  )
  if (owner?.role === "tick" && owner.key === key) {
    let alive = false
    try {
      process.kill(Number(owner.pid), 0)
      alive = true
    } catch {
      alive = false
    }
    if (!alive) fs.rmSync(layout(h).lock, { recursive: true, force: true })
  }
  const was = readAuto(key, h)
  if (was)
    writeWhole(files.auto, JSON.stringify({ ...was, on: false, until: new Date(now()).toISOString() }, null, 2) + "\n")
  const read = readIntake(o.root)
  const machine = machineState(h, o.hardware ?? readHardwareId)
  const released = read.state === "ok" && machine && whoHolds(read, machine).holds === "this"
  if (released) {
    writeIntake(o.root, null, "switched off", { now })
    writeSeen(key, readIntake(o.root), h, now)
  }
  out.write(
    [
      "automatic Voice Memos intake is off here: no agent of this workspace is loaded, and its plist is gone.",
      "what is in this Mac's spool stays, and the next /fetch-voice-memos here files it.",
      released
        ? `intake is released: commit and push the intake file: git add ${INTAKE_FILE} && git commit -m "Voice Memos intake switched off" && git push`
        : "this Mac did not hold intake; the intake file is as it was.",
      "",
    ].join("\n")
  )
  return 0
}

// ── auto status (12.5) ─────────────────────────────────────────────────────────────────────────────

export function autoStatus(o: AutoOptions): number {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const h = o.home ?? homeOf(env)
  const key = workspaceKey(o.root)
  const files = workspaceFiles(key, h)
  const a = readAuto(key, h)
  const uid = o.uid ?? process.getuid?.() ?? 0
  const loaded = launchctl(["print", `gui/${uid}/${agentLabel(key)}`], env).status === 0
  const setting = chosenFolder({ env, root: o.root })
  const mismatch = a?.on ? folderMismatch(a.folder, setting) : null
  const markerDiffers = a?.on ? markerMismatch(a.marker, markerOrNull(env, o.root)) : null
  const last = readJSON<{ star_folder?: unknown }>(files.lastRun, {})
  const read = readIntake(o.root)
  const holder = read.state === "ok" ? read.intake.holder : null
  const tick = readJSON<Record<string, any>>(files.tick, {})
  const lastTick = tick.last_tick ?? null
  const spool = (() => {
    try {
      return fs.readdirSync(files.spool).filter(n => n.endsWith(".json")).length
    } catch {
      return 0
    }
  })()
  out.write(
    [
      a?.on && (!a.node || !fs.existsSync(a.node))
        ? // the doctor's row says the same (test-stage finding: status said "on" while the tick could not start)
          `automatic intake: on here, but the agent's node is missing (${a.node || "none recorded"}); the agent is ${loaded ? "loaded" : "not loaded"} and its tick cannot start: a person, in a terminal of their own: npx dt-voice-memos auto on`
        : a?.on
          ? `automatic intake: on here; the agent is ${loaded ? "loaded" : "not loaded"}`
          : `automatic intake: off on this Mac; the agent is ${loaded ? "loaded (auto off takes it away)" : "not loaded"}`,
      `folder: ${describeFolder(a?.on ? a.folder : setting)}`,
      ...(mismatch ? [mismatch] : []),
      ...(markerDiffers ? [markerDiffers] : []),
      ...(last.star_folder === true ? [STAR_FOLDER_LINE] : []),
      `intake: ${read.state === "unreadable" ? `the intake file cannot be read (${read.reason})` : holder ? `held by ${holder.name} since ${holder.since}` : "held by no Mac"}`,
      `last tick: ${lastTick ? `${lastTick.instant} ${lastTick.outcome}` : "none"}${tick.counts ? ` (${counted(tick.counts)})` : ""}`,
      `spool: ${spool} waiting to be filed`,
      "",
    ].join("\n")
  )
  return 0
}

const counted = (c: Record<string, number>) =>
  Object.entries(c)
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`)
    .join(", ")

// ── the tick (12.3) ────────────────────────────────────────────────────────────────────────────────

export type TickOutcome =
  | "off"
  | "no-state"
  | "other-mac"
  | "foreign"
  | "intake-unknown"
  | "waiting"
  | "spool-full"
  | "quiet"
  | RunNote["outcome"]

export interface TickOptions {
  key: string
  home?: string
  env?: Env
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** the store folder's mtime in ms, or null when `stat` is refused; a test's stand-in */
  storeMtime?: () => number | null
  launcher?: Launcher
  hardware?: HardwareReader
  pinned?: string | null
}

export interface TickResult {
  outcome: TickOutcome
  /** how many runs of the engine this tick made (0, 1, or 2 with the settle re-check) */
  runs: number
  note: RunNote | null
}

function defaultStoreMtime(h: string): () => number | null {
  return () => {
    try {
      return fs.statSync(storeFolder(h)).mtimeMs
    } catch {
      return null
    }
  }
}

function spoolSize(dir: string): { items: number; bytes: number } {
  let items = 0
  let bytes = 0
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return { items, bytes }
  }
  for (const n of names) {
    if (n.endsWith(".json")) items++
    try {
      const st = fs.statSync(path.join(dir, n))
      if (st.isFile()) bytes += st.size
    } catch {
      // gone meanwhile
    }
  }
  return { items, bytes }
}

/** The engine's outcomes of a run that listed the folder (the helper answered); every other one saw nothing. */
const LISTED = new Set<string>(["ok", "no-folder", "refused", "failed"])

/** One tick of the agent: whether to start the helper, then the engine's runs (12.3). */
export async function tick(o: TickOptions): Promise<TickResult> {
  const env = o.env ?? process.env
  const h = o.home ?? homeOf(env)
  const now = o.now ?? Date.now
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const statStore = o.storeMtime ?? defaultStoreMtime(h)
  const files = workspaceFiles(o.key, h)
  const done = (outcome: TickOutcome, runs = 0, note: RunNote | null = null): TickResult => {
    const t = readJSON<Record<string, unknown>>(files.tick, {})
    try {
      writeWhole(
        files.tick,
        JSON.stringify({ ...t, last_tick: { instant: new Date(now()).toISOString(), outcome } }, null, 2) + "\n"
      )
    } catch {
      // a tick that cannot write its stamp still ends
    }
    return { outcome, runs, note }
  }

  const auto = readAuto(o.key, h)
  if (!auto) return { outcome: "no-state", runs: 0, note: null }
  if (!auto.on) return done("off")
  const machine = machineState(h, o.hardware ?? readHardwareId)
  if (!machine) return done("intake-unknown")
  if (machine.foreign) return done("foreign")
  const seen = readSeen(o.key, h)
  if (!seen || seen.state === "unreadable") return done("intake-unknown")
  if (seen.holder && seen.holder.mac !== machine.id) return done("other-mac")

  const tick = readJSON<Record<string, any>>(files.tick, {})
  const lastList = tick.last_list ?? null
  const lastAt = lastList ? Date.parse(lastList.instant) : NaN
  const t0 = now()
  if (lastList && (lastList.outcome === "refused" || lastList.outcome === "failed") && t0 - lastAt < REFUSED_WAIT_MS)
    return done("waiting")
  const size = spoolSize(files.spool)
  if (size.items > SPOOL_MAX_ITEMS || size.bytes > SPOOL_MAX_BYTES) return done("spool-full")

  // the quiet rule: the helper's own read fires the watch, so start only on a change this tick can see
  const mtime = statStore()
  const settleAt = typeof tick.settle_at === "string" ? Date.parse(tick.settle_at) : NaN
  if (mtime === null) {
    if (Number.isFinite(lastAt) && t0 - lastAt < NO_STAT_WAIT_MS) return done("quiet")
  } else {
    const changed = tick.store_mtime !== mtime
    const settled = Number.isFinite(settleAt) && settleAt <= t0
    const stale = !Number.isFinite(lastAt) || t0 - lastAt >= NET_MS
    if (!changed && !settled && !stale) return done("quiet")
  }

  const once = () =>
    runCopy({
      workspace: { key: o.key, name: auto.workspace ?? undefined },
      role: "tick",
      folder: auto.folder,
      marker: auto.marker,
      home: h,
      env,
      now,
      launcher: o.launcher,
      pinned: o.pinned,
    })
  const stampMtime = (m: number | null) => {
    const t = readJSON<Record<string, unknown>>(files.tick, {})
    writeWhole(files.tick, JSON.stringify({ ...t, store_mtime: m }, null, 2) + "\n")
  }
  // the store's mtime is taken as seen only by a run that listed: one that met the lock held, or stopped before the
  // helper, leaves it for the next tick
  const listed = (n: RunNote) => LISTED.has(n.outcome)
  let note = await once()
  if (listed(note)) stampMtime(mtime)
  let runs = 1
  // a run that met the lock held is come back for, a minute apart, while the lock is held, for at most BUSY_LIMIT_MS
  const busySince = now()
  while (note.outcome === "busy" && now() - busySince < BUSY_LIMIT_MS) {
    await sleep(BUSY_RETRY_MS)
    const m = statStore()
    note = await once()
    if (listed(note)) stampMtime(m)
    runs++
  }
  // a memo settling soon is come back for, once
  const next = note.settle_at ? Date.parse(note.settle_at) : NaN
  if (note.outcome === "ok" && Number.isFinite(next) && next - now() <= SETTLE_LOOK_MS) {
    await sleep(Math.max(0, next + SETTLE_MARGIN_MS - now()))
    const m2 = statStore()
    note = await once()
    if (listed(note)) stampMtime(m2)
    runs++
  }
  return done(note.outcome, runs, note)
}

// ── the command's `auto` verbs, for bin/dt-voice-memos (Task 5) and a person ──────────────────────

/** `auto on [--take-over] [--name <text>]`, `auto off`, `auto status`; the workspace is the root given. */
export async function autoMain(argv: string[], o: Omit<AutoOptions, "takeOver" | "name">): Promise<number> {
  const err = o.err ?? process.stderr
  const [verb, ...rest] = argv
  let takeOver = false
  let name: string | undefined
  for (let i = 0; i < rest.length; i++) {
    if (verb === "on" && rest[i] === "--take-over") takeOver = true
    else if (verb === "on" && rest[i] === "--name" && rest[i + 1] && !rest[i + 1].startsWith("--")) name = rest[++i]
    else {
      err.write(`auto ${verb ?? ""}: unknown argument: ${rest[i]}\n`)
      return 2
    }
  }
  if (verb === "on") return autoOn({ ...o, takeOver, name })
  if (verb === "off") return autoOff(o)
  if (verb === "status") return autoStatus(o)
  err.write("usage: npx dt-voice-memos auto on [--take-over] [--name <text>] | auto off | auto status\n")
  return 2
}

// `node lib/voiceMemos/auto.ts on|off|status …` from a workspace: the verbs before Task 5's command wraps them.
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const find = (from: string): string => {
    for (let d = path.resolve(from); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, "package.json")) && fs.existsSync(path.join(d, "package-lock.json"))) return d
      if (path.dirname(d) === d) return path.resolve(from)
    }
  }
  autoMain(process.argv.slice(2), { root: process.env.DT_WORKSPACE || find(process.cwd()) }).then(
    code => process.exit(code),
    e => {
      console.error(errorLine(e))
      process.exit(1)
    }
  )
}
