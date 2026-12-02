#!/usr/bin/env node
// The Voice Memos step: what /fetch-voice-memos runs, and so the first thing /process-new-meetings does.
//
//   dt run @dreamteamer/connectors-macos voice-memos-step [--dry-run] [--since YYYY-MM-DD] [--folder "<name>"]
//
// It runs `dt-voice-memos` (the shell tool beside this file) from the workspace root, so the memos recorded
// since its last run are in the recordings inbox before the pipeline imports it. What it adds is the guard and
// the note:
//
// - Off a Mac, or where no helper is built yet, it prints ONE `voice memos: skipped` line, runs nothing, builds
//   nothing, writes nothing, and exits 0: a workspace that never set this up is exactly as it was.
// - A helper that is there and cannot be used (not executable, or not hardened) is a REFUSED run, not a skip:
//   one `voice memos: refused` line with the reason and the fix, a note, exit 4. Nothing is started.
// - It never builds the helper and never signs it. The helper holds a person's Full Disk Access grant, and a
//   new build or signature voids it; setting it up, and `harden --resign`, are a person's acts.
// - With VOICE_MEMOS_FOLDER set (the process's environment first, then the workspace's .env) only that Voice
//   Memos folder is copied; `--folder` wins. With neither, every folder is read, and a closing line says so.
// - After a run or a refusal it writes the last-run note (lib/helper.ts): the time, dry run or not, the exit
//   code, the outcome, the checksum of the helper that was there, the tool's one counts line and the helper's
//   own error line. Never another line: every other line may hold a memo's title.
//
// It exits with the tool's own code (3: the helper did not read the store; 4: refused). No exit of this step is
// a reason to stop the pipeline: the caller says what it printed and goes on with the inbox as it is.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { findWorkspace } from "../lib/findWorkspace.ts"
import {
  countsLine,
  helperPath,
  helperState,
  writeLastRun,
  type HelperState,
  type LastRun,
  type Outcome,
} from "../lib/helper.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

/** The shell tool: the file beside this one, in the source tree and in the build alike. */
export const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "dt-voice-memos")
export const FOLDER_SETTING = "VOICE_MEMOS_FOLDER"

/**
 * What the step does here. Exactly one of three: it runs (`run`); it is skipped, with nothing wrong (`skipped`:
 * not a Mac, or no helper built yet); or it is refused (`refused`: a helper is there and cannot be used).
 */
export interface Plan {
  run: boolean
  skipped: boolean
  refused: "unhardened" | "not-executable" | null
  /** Why it is skipped or refused. */
  reason: string | null
  /** What a person does about a refusal. */
  fix: string | null
  /** The helper the tool will use; null off a Mac, where none is looked at. */
  helper: string | null
  sha256: string | null
}
const NOT_RUN: Plan = {
  run: false,
  skipped: false,
  refused: null,
  reason: null,
  fix: null,
  helper: null,
  sha256: null,
}

/**
 * Whether the step runs here, and why not. The helper it looks at is the one the tool will use (the same
 * variable, the same default), so the tool finds a helper and never builds one inside a step. `state` is the
 * probe, which a test replaces.
 */
export function plan({
  platform,
  env,
  home,
  state = helperState,
}: {
  platform: string
  env: Env
  home: string
  state?: (file: string) => HelperState
}): Plan {
  if (platform !== "darwin")
    return { ...NOT_RUN, skipped: true, reason: "not a Mac: Apple Voice Memos are copied on macOS only" }
  const helper = helperPath(env, home)
  const s = state(helper)
  if (!s.present)
    return {
      ...NOT_RUN,
      skipped: true,
      helper,
      reason: `the Voice Memos helper is not built on this Mac (${helper}); set it up once: npx dt-voice-memos --dry-run, then its Full Disk Access grant (the importing-voice-memos skill has the steps)`,
    }
  if (!s.executable)
    return {
      ...NOT_RUN,
      refused: "not-executable",
      reason: `the Voice Memos helper is there but not executable (${helper})`,
      fix: `chmod u+x "${helper}" (never rebuild it: a new build voids its grant)`,
      helper,
      sha256: s.sha256,
    }
  if (!s.hardened)
    return {
      ...NOT_RUN,
      refused: "unhardened",
      reason: `the Voice Memos helper is not hardened (flags: ${s.flags ?? "none"}${s.entitlements ? ", with entitlements" : ""}) (${helper})`,
      fix: "a person, in a terminal of their own (a session never runs it): npx dt-voice-memos harden --resign, then the helper's Full Disk Access entry off and on",
      helper,
      sha256: s.sha256,
    }
  return { ...NOT_RUN, run: true, helper, sha256: s.sha256 }
}

/** Only the tool's own three flags pass; anything else is a usage error, so nothing unexpected reaches the tool. */
export function parseArgs(argv: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") out.push(a)
    else if (a === "--since" || a === "--folder") {
      const v = argv[i + 1]
      if (v == null || v.startsWith("--")) throw new Error(`${a} needs a value`)
      if (a === "--since" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("--since takes YYYY-MM-DD")
      out.push(a, v)
      i++
    } else throw new Error(`unknown argument: ${a}`)
  }
  return out
}

const HELPER_LINE = "the helper could not read the Voice Memos store: "

/**
 * What the doctor is told about a run. The summary is the tool's counts line only, and the reason only the
 * helper's own error line: every other line, on stdout and stderr alike, may carry a memo's title.
 */
export function outcome(
  code: number,
  stdout: string,
  stderr = ""
): { exit: number; outcome: Outcome; summary: string | null; reason: string | null } {
  const summary =
    String(stdout)
      .split("\n")
      .map(countsLine)
      .filter((l): l is string => l !== null)
      .pop() ?? null
  const helperLine = String(stderr)
    .split("\n")
    .find(l => l.startsWith(HELPER_LINE))
  const said = helperLine ? helperLine.slice(HELPER_LINE.length).trim().slice(0, 200) : ""
  let kind: Outcome = "failed"
  let reason: string | null = said || null
  if (code === 0) kind = "ok"
  else if (code === 3 && !/did not finish/.test(said)) kind = "grant"
  else if (code === 4) {
    // the tool's own gate refused (the helper changed between this step's look and the tool's)
    kind = /not executable/.test(stderr) ? "not-executable" : "unhardened"
    reason = kind === "not-executable" ? "not executable" : "not hardened"
  }
  return { exit: code, outcome: kind, summary, reason }
}

/** VOICE_MEMOS_FOLDER: the process's own variable first, then the workspace's .env; null when neither names a folder. */
export function folderSetting({ env, root }: { env: Env; root: string }): string | null {
  const own = env[FOLDER_SETTING]?.trim()
  if (own) return own
  let text: string
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8").replace(/^\uFEFF/, "")
  } catch {
    return null
  }
  let value: string | null = null
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?VOICE_MEMOS_FOLDER\s*=(.*)$/.exec(line)
    if (!m) continue
    let v = m[1].trim()
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) v = v.slice(1, -1)
    value = v === "" ? null : v
  }
  return value
}

/**
 * Runs the tool and records the outcome. `tool` and `home` are parameters so a test can run a stand-in. The tool
 * is started with bash, as its first line asks, so it runs whether or not an install kept its execute bit; its
 * lines pass through to the person as they come.
 */
export async function runStep({
  tool = TOOL,
  args,
  root,
  home,
  env = process.env,
  helperSha = null,
  out = process.stdout,
  err = process.stderr,
}: {
  tool?: string
  args: string[]
  root: string
  home: string
  env?: Env
  helperSha?: string | null
  out?: Sink
  err?: Sink
}): Promise<LastRun> {
  const child = spawn("/bin/bash", [tool, ...args], {
    cwd: root,
    env: { ...env, DT_WORKSPACE: root },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (b: Buffer) => {
    stdout += b
    out.write(b)
  })
  child.stderr.on("data", (b: Buffer) => {
    stderr += b
    err.write(b)
  })
  const code = await new Promise<number>(resolve => {
    child.on("error", e => {
      err.write(`voice-memos-step: ${e.message}\n`)
      resolve(1)
    })
    child.on("close", (c, signal) => resolve(c ?? (signal ? 1 : 0)))
  })
  const record: LastRun = {
    at: new Date().toISOString(),
    dry_run: args.includes("--dry-run"),
    ...outcome(code, stdout, stderr),
    helper_sha256: helperSha,
  }
  writeLastRun(home, record)
  return record
}

export async function main({
  argv = process.argv.slice(2),
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  cwd = process.cwd(),
  out = process.stdout,
  err = process.stderr,
  tool = TOOL,
  state = helperState,
}: {
  argv?: string[]
  platform?: string
  env?: Env
  home?: string
  cwd?: string
  out?: Sink
  err?: Sink
  tool?: string
  state?: (file: string) => HelperState
} = {}): Promise<number> {
  let args: string[]
  try {
    args = parseArgs(argv)
  } catch (e) {
    err.write(`voice-memos-step: ${(e as Error).message}\n`)
    return 2
  }
  const p = plan({ platform, env, home, state })
  if (p.skipped) {
    out.write(`voice memos: skipped — ${p.reason}\n`)
    return 0
  }
  const dryRun = args.includes("--dry-run")
  if (p.refused) {
    out.write(`voice memos: refused — ${p.reason}; nothing was started. The fix: ${p.fix}\n`)
    writeLastRun(home, {
      at: new Date().toISOString(),
      dry_run: dryRun,
      exit: 4,
      outcome: p.refused,
      helper_sha256: p.sha256,
      summary: null,
      reason: p.refused === "not-executable" ? "not executable" : "not hardened",
    })
    return 4
  }
  const root = env.DT_WORKSPACE || findWorkspace(cwd) || cwd
  const folder = args.includes("--folder") ? null : folderSetting({ env, root })
  const everyFolder = !args.includes("--folder") && folder === null
  const r = await runStep({
    tool,
    args: folder === null ? args : [...args, "--folder", folder],
    root,
    home,
    env,
    helperSha: p.sha256,
    out,
    err,
  })
  if (r.outcome === "ok") {
    if (everyFolder)
      out.write(
        `voice memos: every Voice Memos folder was read; to copy only one, set ${FOLDER_SETTING}=<its name> in the workspace's .env (or pass --folder "<its name>")\n`
      )
  } else if (r.outcome === "grant")
    err.write(
      `voice memos: the helper did not read the store, most often because its Full Disk Access grant is missing or no longer covers it; grant it to ${p.helper} and to nothing else (if its entry is already listed and on, switch it off and on), then run again. The pipeline goes on with the inbox as it is.\n`
    )
  else if (r.outcome === "unhardened" || r.outcome === "not-executable")
    err.write(`voice memos: the copy was refused (exit ${r.exit}); the pipeline goes on with the inbox as it is.\n`)
  else err.write(`voice memos: the copy failed (exit ${r.exit}); the pipeline goes on with the inbox as it is.\n`)
  return r.exit ?? 1
}

// The main guard resolves both sides, so the script still runs when it is reached through a link (npm link,
// a module folder linked into a workspace).
const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  main().then(
    code => process.exit(code),
    e => {
      console.error(e)
      process.exit(1)
    }
  )
}
