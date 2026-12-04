// What every Mac-only test of this module shares: a home folder that is always a temporary one, a synthetic
// Voice Memos store, helpers built three ways, a library that tries to get its code into a helper, and a
// one-shot launchd job.
//
// ⚠ NOTHING HERE MAY REACH THE REAL HOME. On a Mac that uses this package, the helper under the real home
// folder holds its owner's Full Disk Access grant, and a build, a signature or a start of it is the one thing
// a test run must never cause. So every run goes through `sandboxed()`, which refuses an environment whose
// HOME or VOICE_MEMOS_* paths are missing or lie outside the temporary folder: a forgotten variable fails the
// test instead of falling back to the person's own files.
import assert from "node:assert/strict"
import { beforeEach, after as afterAll } from "node:test"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { C as cUnder, launchAgents } from "../lib/voiceMemos/paths.ts"

export const MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
export const TOOL = path.join(MODULE, "bin", "dt-voice-memos")
export const HELPER_SOURCE = path.join(MODULE, "bin", "voice-memos-helper.swift")
/** Seconds between the Unix epoch and Apple's (2001-01-01), which the store's dates count from. */
export const APPLE = 978307200
const TMP = fs.realpathSync(os.tmpdir())

const isProgram = (file: string) => {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}
export const onPath = (bin: string, PATH = process.env.PATH ?? "") =>
  PATH.split(path.delimiter).some(d => d !== "" && isProgram(path.join(d, bin)))

/**
 * What a Mac-only test runs: the compiler and the signer the tool itself uses, sqlite3 for the store, clang for
 * the injected library, and ffmpeg (with ffprobe and afinfo) for memo audio that reads as audio.
 */
export const NEEDED = ["swiftc", "codesign", "sqlite3", "clang", "ffmpeg", "ffprobe", "afinfo"]
export const missingTools = NEEDED.filter(bin => !onPath(bin))
export const onMac = process.platform === "darwin" && missingTools.length === 0
/**
 * Where VOICE_MEMOS_TESTS_REQUIRED=1 (the macOS job of CI), a Mac-only test may not be skipped: on a machine
 * that cannot run it, it runs and fails. Otherwise a suite that ran nowhere would read as one that passed.
 */
export const required = process.env.VOICE_MEMOS_TESTS_REQUIRED === "1"
/** The `skip` of a Mac-only suite: false where it runs (a Mac with the tools, or anywhere it is required), the reason elsewhere. */
export function macOnlySkip({
  platform,
  missing,
  required,
}: {
  platform: string
  missing: string[]
  required: boolean
}): false | string {
  if (platform === "darwin" && missing.length === 0) return false
  return required ? false : "macOS with swiftc, codesign and sqlite3 only"
}
export const macOnly = macOnlySkip({ platform: process.platform, missing: missingTools, required })

// ── a skip is a failure where the tests are required ─────────────────────────────────────────────
//
// Under VOICE_MEMOS_TESTS_REQUIRED=1 a test that skips itself at run time (`t.skip(…)`, R1's `t.skip(NO_LAUNCHD)`
// included) or marks itself todo FAILS, with the reason it gave; and a file in which no test ran at all (a
// --test-name-pattern that selected nothing, or every suite skipped) fails in its last hook. So a visible test's
// runner can only pass by running what it names. A skip written in a test's options (`{ skip: … }`) is decided
// before any hook runs and is not caught here: the Mac-only suites take `macOnly`, which is false where the tests
// are required, and the off-a-Mac tests skip on a Mac by design.
let testsRan = 0
if (required) {
  beforeEach(t => {
    testsRan++
    const refuse = (what: string) => (message?: string) => {
      throw new Error(
        `${what} under VOICE_MEMOS_TESTS_REQUIRED=1, which makes a ${what} a failure: ${message ?? "no reason given"}`
      )
    }
    Object.assign(t, { skip: refuse("skip"), todo: refuse("todo") })
  })
  afterAll(() => {
    if (testsRan === 0)
      throw new Error(
        "no test ran in this file under VOICE_MEMOS_TESTS_REQUIRED=1: a --test-name-pattern selected nothing, or every test was skipped"
      )
  })
}

// ── the sandbox ──────────────────────────────────────────────────────────────────────────────────

export interface Sandbox {
  dir: string
  home: string
  helperDir: string
  helper: string
  store: string
  inbox: string
  state: string
  lastRun: string
  env: Record<string, string>
}

const made: string[] = []
/** Remove every temporary folder this process made. Call from an `after` hook. */
export const cleanupSandboxes = () => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
}
export const tempDir = (prefix = "dt-voice-memos-") => {
  const dir = fs.mkdtempSync(path.join(TMP, prefix))
  made.push(dir)
  return dir
}

/**
 * A temporary home with the helper folder where the tool puts it by default (so the path holds a space), an
 * inbox, and the environment of a run: PATH, the home and the four folders, and nothing else of the process's
 * own, so a variable set outside the suite cannot change what a test measures.
 */
export function sandbox(homeName = "home"): Sandbox {
  const dir = tempDir()
  const home = path.join(dir, homeName)
  const helperDir = path.join(home, "Library", "Application Support", "dreamteamer", "voice-memos-helper")
  const store = path.join(dir, "store")
  const inbox = path.join(dir, "inbox")
  const state = path.join(dir, "state", "voice-memos-copied.tsv")
  fs.mkdirSync(home)
  fs.mkdirSync(inbox)
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    VOICE_MEMOS_HELPER_DIR: helperDir,
    VOICE_MEMOS_STORE: store,
    VOICE_MEMOS_INBOX: inbox,
    VOICE_MEMOS_STATE: state,
  }
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR
  return {
    dir,
    home,
    helperDir,
    helper: path.join(helperDir, "voice-memos-helper"),
    store,
    inbox,
    state,
    lastRun: path.join(home, ".local", "state", "dreamteamer", "voice-memos-last-run.json"),
    env,
  }
}

export const SANDBOX_KEYS = [
  "HOME",
  "VOICE_MEMOS_HELPER_DIR",
  "VOICE_MEMOS_STORE",
  "VOICE_MEMOS_INBOX",
  "VOICE_MEMOS_STATE",
]
const inTemp = (p: string) => path.resolve(p).startsWith(TMP + path.sep)
/** The environment itself, or a failed assertion when a run with it could touch a file outside the temporary folder. */
export function sandboxed(env: Record<string, string | undefined>): Record<string, string> {
  for (const key of SANDBOX_KEYS) {
    const value = env[key]
    assert.ok(value, `${key} is not set: this run could fall back to the real home folder`)
    assert.ok(inTemp(value), `${key} is outside the temporary folder: this run could reach a person's own files`)
  }
  // Release 2: every path of the package derives from HOME (lib/voiceMemos/paths.ts); held to the temporary folder
  for (const [what, p] of [
    ["the package's folder C", cUnder(env.HOME as string)],
    ["the LaunchAgents folder", launchAgents(env.HOME as string)],
  ])
    assert.ok(inTemp(p), `${what} resolves outside the temporary folder: ${p}`)
  return env as Record<string, string>
}

/** Run the shell tool in a sandbox; `extra` lays variables over the sandbox's own (never over the guard). */
export function tool(sb: Sandbox, args: string[] = [], extra: Record<string, string> = {}) {
  return spawnSync(TOOL, args, {
    env: sandboxed({ ...sb.env, ...extra }),
    cwd: sb.dir,
    encoding: "utf8",
    timeout: 180_000,
  })
}

/** Start a helper binary directly. Only one inside the temporary folder: the real one is never started by a test. */
export function startHelper(file: string, args: string[], env: Record<string, string> = {}) {
  assert.ok(inTemp(file), "a test starts only a helper it built in the temporary folder")
  return spawnSync(file, args, { env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8", timeout: 60_000 })
}

// ── the synthetic store ──────────────────────────────────────────────────────────────────────────

/**
 * The store of the tool's first test: a CloudRecordings.db made with the system's sqlite3 and one small audio
 * file per memo that is on this Mac. Two memos of the folder Meetings are new; one is in Recently Deleted, one
 * in another folder, one older than the window, and one has no file yet. With `stale`, one more memo of
 * Meetings whose audio file was last changed ten days ago: the helper stages only audio changed since the
 * window opened, so that memo is left out by a copy that went through the helper and taken by one that did not.
 * `folder` renames the folder Meetings (a name with a quote or an accent is a name too).
 */
export function fixtureStore(dir: string, { stale = false, folder = "Meetings" } = {}) {
  const now = Math.floor(Date.now() / 1000) - APPLE
  fs.mkdirSync(dir, { recursive: true })
  const rows: (string | number)[][] = [
    ["u1", now - 3600, "New Recording 3", "a.m4a", 1, "NULL"],
    ["u2", now - 1800, "2026 11 17 0930 northwind weekly dana sam", "b.m4a", 1, "NULL"],
    ["u3", now - 900, "harbor mutual call", "c.m4a", 1, now], // Recently Deleted
    ["u4", now - 600, "personal note", "d.m4a", 2, "NULL"], // another folder
    ["u5", now - 86400 * 30, "last month", "e.m4a", 1, "NULL"], // before the window
    ["u6", now - 300, "still in icloud", "missing.m4a", 1, "NULL"], // no file on this Mac
  ]
  if (stale) rows.push(["u7", now - 1200, "priya tom follow up", "f.m4a", 1, "NULL"])
  const sql = [
    "CREATE TABLE ZFOLDER(Z_PK INTEGER PRIMARY KEY, ZENCRYPTEDNAME TEXT)",
    `INSERT INTO ZFOLDER VALUES(1,'${folder.replace(/'/g, "''")}'),(2,'Personal')`,
    "CREATE TABLE ZCLOUDRECORDING(ZUNIQUEID TEXT, ZDATE REAL, ZDURATION REAL, ZENCRYPTEDTITLE TEXT, ZPATH TEXT, ZFOLDER INT, ZEVICTIONDATE REAL)",
    ...rows.map(([u, d, t, p, f, e]) => `INSERT INTO ZCLOUDRECORDING VALUES('${u}',${d},4,'${t}','${p}',${f},${e})`),
  ].join(";")
  const made = spawnSync("sqlite3", [path.join(dir, "CloudRecordings.db"), sql], { encoding: "utf8" })
  assert.equal(made.status, 0, made.stderr)
  for (const f of ["a", "b", "c", "d", "e"]) fs.writeFileSync(path.join(dir, `${f}.m4a`), `audio ${f}`)
  if (stale) {
    const file = path.join(dir, "f.m4a")
    fs.writeFileSync(file, "audio f")
    const tenDaysAgo = new Date(Date.now() - 10 * 86400 * 1000)
    fs.utimesSync(file, tenDaysAgo, tenDaysAgo)
  }
  return { audio: fs.readdirSync(dir).filter(f => f.endsWith(".m4a")).length }
}

/** The files a copy left in the inbox, sorted. */
export const landed = (sb: Sandbox) => {
  const dir = path.join(sb.inbox, "meeting-recordings")
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
}

// ── helpers, built three ways ────────────────────────────────────────────────────────────────────

const must = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 180_000 })
  assert.equal(r.status, 0, `${cmd} ${args.join(" ")}\n${r.stderr}`)
  return r
}

let control: string | null = null
/** One build of the package's helper per process, the 0.1.1 way: `swiftc -O`, under the final file name, no signing after it. */
function controlBinary(): string {
  if (control) return control
  const out = path.join(tempDir("dt-voice-memos-build-"), "voice-memos-helper")
  must("swiftc", ["-O", "-o", out, HELPER_SOURCE])
  return (control = out)
}
const put = (from: string, dir: string) => {
  assert.ok(inTemp(dir), "a test puts a helper only in the temporary folder")
  fs.mkdirSync(dir, { recursive: true })
  const to = path.join(dir, "voice-memos-helper")
  fs.copyFileSync(from, to)
  fs.chmodSync(to, 0o755)
  return to
}

/**
 * The helper as 0.1.1 built it: linker-signed, without the hardened runtime. The build is the same bytes in
 * any folder as long as the file is named `voice-memos-helper`, so it is built once and copied.
 */
export const buildControlHelper = (dir: string) => put(controlBinary(), dir)

/** The same build signed as the tool signs it: ad hoc, the hardened runtime, no entitlements. */
export function buildHardenedHelper(dir: string): string {
  const file = put(controlBinary(), dir)
  must("codesign", ["--force", "-s", "-", "--options", "runtime", file])
  return file
}

/** A helper that carries the runtime flag AND an entitlement that hands injection back: not hardened, whatever its flags say. */
export function buildEntitledHelper(dir: string): string {
  const file = put(controlBinary(), dir)
  const plist = path.join(tempDir("dt-voice-memos-entitlements-"), "entitlements.plist")
  fs.writeFileSync(
    plist,
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict><key>com.apple.security.cs.allow-dyld-environment-variables</key><true/></dict></plist>',
      "",
    ].join("\n")
  )
  must("codesign", ["--force", "-s", "-", "--options", "runtime", "--entitlements", plist, file])
  return file
}

/**
 * A program at the helper's file name that writes `marker` the moment it is started, signed ad hoc WITHOUT the
 * runtime flag. A test that finds no marker has shown that nothing started it.
 */
export function buildMarkerHelper(dir: string, marker: string): string {
  assert.ok(inTemp(dir) && inTemp(marker))
  fs.mkdirSync(dir, { recursive: true })
  const source = path.join(tempDir("dt-voice-memos-marker-"), "marker.swift")
  fs.writeFileSync(
    source,
    [
      "import Foundation",
      `FileManager.default.createFile(atPath: ${JSON.stringify(marker)}, contents: Data("started\\n".utf8))`,
      "let args = CommandLine.arguments",
      'if args.count == 4 { try? "ok 0\\n".write(toFile: args[2] + "/.done", atomically: true, encoding: .utf8) }',
      "",
    ].join("\n")
  )
  const file = path.join(dir, "voice-memos-helper")
  must("swiftc", ["-O", "-o", file, source])
  must("codesign", ["--force", "-s", "-", file])
  return file
}

/** A library whose constructor writes the file named in INJECT_MARKER: code that ran inside whatever loaded it. */
export function injectLibrary(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  const source = path.join(dir, "inject.c")
  fs.writeFileSync(
    source,
    [
      "#include <stdio.h>",
      "#include <stdlib.h>",
      "__attribute__((constructor)) static void mark(void) {",
      '  const char *file = getenv("INJECT_MARKER");',
      "  if (!file) return;",
      '  FILE *out = fopen(file, "w");',
      '  if (out) { fputs("injected\\n", out); fclose(out); }',
      "}",
      "",
    ].join("\n")
  )
  const lib = path.join(dir, "inject.dylib")
  must("clang", ["-dynamiclib", "-o", lib, source])
  return lib
}

// ── reading a file's identity ────────────────────────────────────────────────────────────────────

export const sha256 = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")

/** The signature's flags as codesign prints them (`adhoc,runtime`), or null when it reads none. */
export function flags(file: string): string | null {
  const r = spawnSync("codesign", ["-dv", "--verbose=2", file], { encoding: "utf8" })
  return /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/im.exec(`${r.stderr}\n${r.stdout}`)?.[1] ?? null
}
/** What `codesign -d --entitlements -` prints on stdout: empty when the signature carries none. */
export const entitlements = (file: string) =>
  spawnSync("codesign", ["-d", "--entitlements", "-", file], { encoding: "utf8" }).stdout

// ── launchd ──────────────────────────────────────────────────────────────────────────────────────

const domain = () => `gui/${process.getuid?.()}`
/** Whether a job can be started in the user's own launchd domain here (not over ssh, and not on every CI runner). */
export const launchdReachable = () => spawnSync("launchctl", ["print", domain()], { stdio: "ignore" }).status === 0
export const NO_LAUNCHD = "the user's launchd domain cannot be reached here"

/** The labels launchd holds in the user's domain that start with `prefix`. */
export function loadedJobs(prefix: string): string[] {
  const r = spawnSync("launchctl", ["print", domain()], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  return [...new Set((r.stdout ?? "").match(new RegExp(`${prefix.replace(/\./g, "\\.")}[\\w.-]*`, "g")) ?? [])]
}

/**
 * Whether the one-shot job the tool started in the run with this process id is still loaded. The tool labels its
 * job with its own pid, so this asks about one run and never about a run of another test file going on beside it.
 */
export const toolJobLoaded = (pid: number | undefined) =>
  spawnSync("launchctl", ["print", `${domain()}/dev.dreamteamer.voice-memos-helper.${pid}`], { stdio: "ignore" })
    .status === 0

/** The label prefix of every job a test loads with launchOnce. */
export const TEST_JOB_PREFIX = "dev.dreamteamer.test.voice-memos."
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
let jobs = 0
/**
 * Start `program` once as a launchd job in the user's domain, the way the tool starts the helper (RunAtLoad,
 * LaunchOnlyOnce), with `env` as the job's EnvironmentVariables; wait until the file `done` exists; and remove
 * the job whatever happened. Null when the domain cannot be reached or refuses the job.
 */
export async function launchOnce({
  program,
  args = [],
  env = {},
  done,
  timeoutMs = 30_000,
}: {
  program: string
  args?: string[]
  env?: Record<string, string>
  done: string
  timeoutMs?: number
}): Promise<{ label: string; finished: boolean } | null> {
  assert.ok(inTemp(program), "a test starts only a helper it built in the temporary folder")
  if (!launchdReachable()) return null
  // a label under dev.dreamteamer.test., the one prefix a test may load into the user's real launchd domain
  const label = `${TEST_JOB_PREFIX}${process.pid}.${++jobs}`
  const plist = path.join(tempDir("dt-voice-memos-job-"), `${label}.plist`)
  const strings = (list: string[]) => list.map(s => `<string>${xml(s)}</string>`).join("")
  fs.writeFileSync(
    plist,
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict>',
      `<key>Label</key><string>${label}</string>`,
      `<key>ProgramArguments</key><array>${strings([program, ...args])}</array>`,
      `<key>EnvironmentVariables</key><dict>${Object.entries(env)
        .map(([k, v]) => `<key>${xml(k)}</key><string>${xml(v)}</string>`)
        .join("")}</dict>`,
      "<key>RunAtLoad</key><true/>",
      "<key>LaunchOnlyOnce</key><true/>",
      "</dict></plist>",
      "",
    ].join("\n")
  )
  try {
    if (spawnSync("launchctl", ["bootstrap", domain(), plist], { stdio: "ignore" }).status !== 0) return null
    const until = Date.now() + timeoutMs
    while (!fs.existsSync(done) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100))
    return { label, finished: fs.existsSync(done) }
  } finally {
    spawnSync("launchctl", ["bootout", `${domain()}/${label}`], { stdio: "ignore" })
  }
}

// ── the frozen helper (Release 2) ────────────────────────────────────────────────────────────────

export const FROZEN = {
  dir: path.join(MODULE, "helper"),
  source: path.join(MODULE, "helper", "main.swift"),
  build: path.join(MODULE, "helper", "build.sh"),
  /** the node writer of the fat Mach-O header that joins the two slices: run by build.sh and by the package build */
  assemble: path.join(MODULE, "helper", "assemble.ts"),
  /** the universal binary: a build output, assembled from the committed slices, never committed itself */
  binary: path.join(MODULE, "helper", "dt-voice-memos-helper"),
  /** the two thin slices, each built, stripped and signed on its own, each under the leak gate's 210 KB: committed */
  slices: {
    arm64: path.join(MODULE, "helper", "slices", "dt-voice-memos-helper.arm64"),
    x86_64: path.join(MODULE, "helper", "slices", "dt-voice-memos-helper.x86_64"),
  },
  lock: path.join(MODULE, "helper", "helper.lock.json"),
  history: path.join(MODULE, "helper", "history.json"),
}
/** The leak gate's size rule (agent-gilad's leak-scan.sh, MAX_BLOB): no tracked file over 210 KB. */
export const MAX_BLOB = 215040
/** Where the helper finds the store and keeps its own folder, under a home (or a test home). */
export const STORE_UNDER_HOME = path.join(
  "Library",
  "Group Containers",
  "group.com.apple.VoiceMemos.shared",
  "Recordings"
)
export const C_UNDER_HOME = path.join("Library", "Application Support", "dreamteamer-connectors-macos")
export const storeOf = (home: string) => path.join(home, STORE_UNDER_HOME)
export const cOf = (home: string) => path.join(home, C_UNDER_HOME)

let variant: string | null = null
/**
 * The logic variant: main.swift compiled with `-D DT_HELPER_TEST` (which adds `--test-home` and `whoami`) and
 * signed exactly as the shipped binary is, by build.sh itself, so the signing cannot drift. Built once per process,
 * in a temporary folder.
 */
export function buildLogicVariant(): string {
  if (variant) return variant
  const out = path.join(tempDir("dt-voice-memos-variant-"), "dt-voice-memos-helper")
  must("bash", [FROZEN.build, "--variant", out])
  return (variant = out)
}

/** A copy of a helper in the temporary folder (so it may be started), its signature intact. */
export function copyHelper(file: string, name = "dt-voice-memos-helper"): string {
  const to = path.join(tempDir("dt-voice-memos-copy-"), name)
  fs.copyFileSync(file, to)
  fs.chmodSync(to, 0o755)
  return to
}

let tone: { m4a: string; qta: string } | null = null
/** One short sine made with ffmpeg as AAC in an .m4a, and the same in a QuickTime .qta, so afinfo and ffprobe read them. */
export function toneFiles(): { m4a: string; qta: string } {
  if (tone) return tone
  const dir = tempDir("dt-voice-memos-tone-")
  const m4a = path.join(dir, "tone.m4a")
  const qta = path.join(dir, "tone.qta")
  must("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=3",
    "-c:a",
    "aac",
    m4a,
  ])
  must("ffmpeg", ["-nostdin", "-loglevel", "error", "-i", m4a, "-c", "copy", "-f", "mov", qta])
  return (tone = { m4a, qta })
}

/** One memo row of the synthetic store. `file` null: the row names no file; `missing`: it names one that is not there. */
export interface SyntheticMemo {
  id: string
  /** the folder's Z_PK; null: a memo in no folder */
  folder: number | null
  title: string
  ext?: "m4a" | "qta"
  /** seconds before now the audio file last changed (default 600: settled) */
  changed?: number
  /** ZDURATION; 0 means still recording */
  duration?: number
  deleted?: boolean
  file?: "none" | "missing" | "present"
  /** ZPATH as written, instead of `<id>.<ext>` */
  zpath?: string
  /** seconds before now the memo started (ZDATE) */
  started?: number
}
/** The four folders: the opted-in one, another with the prefix, one without, and one with a no-break space. */
export const FOLDERS: Record<number, string> = {
  1: "Meetings",
  2: "Meetings Northwind",
  3: "Personal",
  4: "Meetings\u00a0x",
}
/**
 * The default memos: two settled Meetings memos, a .qta, personal-titled ones, one of each kind that must not leave
 * the default folder, and (amendment A) a memo in no folder, which only `*` (every folder) reads.
 */
export const MEMOS: SyntheticMemo[] = [
  { id: "M-ONE", folder: 1, title: "2026 11 17 0930 northwind weekly dana sam" },
  { id: "M-TWO", folder: 1, title: "New Recording 3" },
  { id: "M-QTA", folder: 1, title: "harbor mutual intro", ext: "qta" },
  { id: "M-PERSONAL", folder: 1, title: "Personal call" },
  { id: "M-PERSONAL-LOWER", folder: 1, title: " personal call" },
  { id: "M-DELETED", folder: 1, title: "deleted meeting", deleted: true },
  { id: "M-RECORDING", folder: 1, title: "still recording", duration: 0 },
  { id: "M-FRESH", folder: 1, title: "changed ten seconds ago", changed: 10 },
  { id: "M-ICLOUD", folder: 1, title: "still in icloud", file: "missing" },
  { id: "N-ONE", folder: 2, title: "northwind board" },
  { id: "P-ONE", folder: 3, title: "dentist" },
  { id: "X-ONE", folder: 4, title: "lookalike folder memo" },
  { id: "Z-NOFOLDER", folder: null, title: "unfiled thought" },
]

/**
 * A synthetic Voice Memos store where the helper looks for it under `home`: CloudRecordings.db made with the
 * system's sqlite3, and audio made with ffmpeg so it reads as audio. Each file's time is set to `changed` seconds
 * ago. Also makes `Library/Application Support`, where the helper's own folder goes.
 */
export function syntheticStore(home: string, memos: SyntheticMemo[] = MEMOS, folders = FOLDERS) {
  assert.ok(inTemp(home), "a synthetic store is made only under a temporary home")
  const store = storeOf(home)
  fs.mkdirSync(store, { recursive: true })
  fs.mkdirSync(path.join(home, "Library", "Application Support"), { recursive: true })
  const nowApple = Math.floor(Date.now() / 1000) - APPLE
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  const rows = memos.map((m, i) => {
    const ext = m.ext ?? "m4a"
    const zpath = m.file === "none" ? "NULL" : q(m.zpath ?? `${m.id}.${ext}`)
    const started = nowApple - (m.started ?? 3600 + i * 60)
    return `INSERT INTO ZCLOUDRECORDING VALUES(${q(m.id)},${started},${m.duration ?? 3},${q(m.title)},${zpath},${m.folder ?? "NULL"},${m.deleted ? nowApple : "NULL"})`
  })
  const sql = [
    "CREATE TABLE ZFOLDER(Z_PK INTEGER PRIMARY KEY, ZENCRYPTEDNAME TEXT)",
    ...Object.entries(folders).map(([pk, name]) => `INSERT INTO ZFOLDER VALUES(${pk},${q(name)})`),
    "CREATE TABLE ZCLOUDRECORDING(ZUNIQUEID TEXT, ZDATE REAL, ZDURATION REAL, ZENCRYPTEDTITLE TEXT, ZPATH TEXT, ZFOLDER INT, ZEVICTIONDATE REAL)",
    ...rows,
  ].join(";")
  const made = spawnSync("sqlite3", [path.join(store, "CloudRecordings.db"), sql], { encoding: "utf8" })
  assert.equal(made.status, 0, made.stderr)
  const audio = toneFiles()
  for (const m of memos) {
    if (m.file === "none" || m.file === "missing" || m.zpath) continue
    const ext = m.ext ?? "m4a"
    const file = path.join(store, `${m.id}.${ext}`)
    fs.copyFileSync(ext === "qta" ? audio.qta : audio.m4a, file)
    const when = new Date(Date.now() - (m.changed ?? 600) * 1000)
    fs.utimesSync(file, when, when)
  }
  return { store, c: cOf(home), memos, folders }
}

/** Every file under `dir` with its sha256, by relative path. */
export function hashTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out[path.relative(dir, p)] = e.isSymbolicLink() ? `link:${fs.readlinkSync(p)}` : sha256(p)
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}

/** Every entry under `dir`, folders with a trailing slash, sorted: the census a test holds a run to. */
export function census(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      const rel = path.relative(dir, p)
      if (e.isDirectory()) {
        out.push(rel + "/")
        walk(p)
      } else out.push(rel)
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out.sort()
}

/** One more memo in a synthetic store made by syntheticStore (a row, and its audio unless `file` says otherwise). */
export function addMemo(home: string, m: SyntheticMemo) {
  assert.ok(inTemp(home))
  const store = storeOf(home)
  const nowApple = Math.floor(Date.now() / 1000) - APPLE
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  const ext = m.ext ?? "m4a"
  const zpath = m.file === "none" ? "NULL" : q(m.zpath ?? `${m.id}.${ext}`)
  const sql = `INSERT INTO ZCLOUDRECORDING VALUES(${q(m.id)},${nowApple - (m.started ?? 600)},${m.duration ?? 3},${q(m.title)},${zpath},${m.folder ?? "NULL"},${m.deleted ? nowApple : "NULL"})`
  const r = spawnSync("sqlite3", [path.join(store, "CloudRecordings.db"), sql], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  if (m.file === "none" || m.file === "missing" || m.zpath) return
  const file = path.join(store, `${m.id}.${ext}`)
  fs.copyFileSync(ext === "qta" ? toneFiles().qta : toneFiles().m4a, file)
  const when = new Date(Date.now() - (m.changed ?? 600) * 1000)
  fs.utimesSync(file, when, when)
}

/** Change one column of a memo's row in the synthetic store (a rename, a duration that settles). */
export function setMemo(home: string, id: string, column: "ZENCRYPTEDTITLE" | "ZDURATION", value: string | number) {
  const v = typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`
  const sql = `UPDATE ZCLOUDRECORDING SET ${column}=${v} WHERE ZUNIQUEID='${id.replace(/'/g, "''")}'`
  const r = spawnSync("sqlite3", [path.join(storeOf(home), "CloudRecordings.db"), sql], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
}

/** Set a memo's audio file's time to `secondsAgo` before now (a memo that settles, or one that just changed). */
export function ageMemo(home: string, file: string, secondsAgo: number) {
  const when = new Date(Date.now() - secondsAgo * 1000)
  fs.utimesSync(path.join(storeOf(home), file), when, when)
}

/** A workspace root in the sandbox (a folder with package.json and package-lock.json), its realpath. */
export function workspaceIn(sb: Sandbox, name = "ws"): string {
  const root = path.join(sb.dir, name)
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name }) + "\n")
  fs.writeFileSync(path.join(root, "package-lock.json"), "{}\n")
  return fs.realpathSync(root)
}
