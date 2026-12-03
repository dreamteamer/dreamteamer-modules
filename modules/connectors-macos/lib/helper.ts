// What the step and the setup unit both need to know about the Voice Memos helper, and nothing that changes it:
// where it is, what its signature says, and the note the step leaves after a run.
//
// The helper is the one program a person grants Full Disk Access, so everything here only READS: file metadata,
// the file's bytes for a checksum, and two `codesign` displays. Nothing in this file builds, signs, moves,
// deletes or starts it. The shell tool (`bin/dt-voice-memos`) decides "hardened" the same way, with the same
// two commands; the tests hold both to the same helpers.
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

type Env = Record<string, string | undefined>

/** A command run for its output: `codesign`, and `csrutil status`; a test hands in its own. */
export type Run = (command: string, args: string[]) => { status: number | null; stdout: string; stderr: string }

export const spawnRun =
  (env: Env = process.env): Run =>
  (command, args) => {
    const r = spawnSync(command, args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 })
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
  }

// ── the Mac's System Integrity Protection, as macOS reports it ──────────────────────────────────

/**
 * Whether macOS says System Integrity Protection is on. The hardened runtime keeps a library named in
 * DYLD_INSERT_LIBRARIES out of the helper only where it is: measured on 3 Dec 2026, a GitHub macOS runner
 * reports it disabled, and there an injected library runs inside a helper signed exactly as on a Mac where it
 * is refused. `csrutil status` only reads; it is run by its full path, so a PATH without it changes nothing.
 * Anything but a plain "enabled." or "disabled." (a custom configuration, no answer) is `unknown`.
 */
export type Protection = "on" | "off" | "unknown"
export const CSRUTIL = "/usr/bin/csrutil"
export function systemProtection(run: Run): { state: Protection; said: string } {
  const r = run(CSRUTIL, ["status"])
  const said =
    String(r.stdout ?? "")
      .split("\n")
      .map(l => l.trim())
      .find(l => /^System Integrity Protection status:/i.test(l)) ?? ""
  if (r.status === 0 && /^System Integrity Protection status: enabled\.$/i.test(said)) return { state: "on", said }
  if (r.status === 0 && /^System Integrity Protection status: disabled\.$/i.test(said)) return { state: "off", said }
  return { state: "unknown", said: said.slice(0, 200) }
}

/** The helper's path, as the shell tool computes it: VOICE_MEMOS_HELPER_DIR when it is set and not empty, else under the home. */
export function helperPath(env: Env, home: string): string {
  const dir =
    env.VOICE_MEMOS_HELPER_DIR || path.join(home, "Library", "Application Support", "dreamteamer", "voice-memos-helper")
  return path.join(dir, "voice-memos-helper")
}

export interface HelperState {
  /** Something is at the path: a file, or a link, even one that leads nowhere. */
  present: boolean
  executable: boolean
  /** The signature's flags as codesign prints them (`adhoc,runtime`), or null when it reads no signature. */
  flags: string | null
  /** Whether the signature carries entitlements. */
  entitlements: boolean
  /** The runtime flag AND no entitlements: an entitlement can hand back what the flag takes away. */
  hardened: boolean
  sha256: string | null
  /** When the file was last written: the day it was built, or signed again. */
  built: Date | null
}

/** Reads the helper at `file`. Runs `codesign -dv` and `codesign -d --entitlements -` through `run`, and nothing else. */
export function helperState(file: string, run: Run = spawnRun()): HelperState {
  try {
    fs.lstatSync(file)
  } catch {
    return {
      present: false,
      executable: false,
      flags: null,
      entitlements: false,
      hardened: false,
      sha256: null,
      built: null,
    }
  }
  let executable = false
  try {
    fs.accessSync(file, fs.constants.X_OK)
    executable = true
  } catch {
    /* there, and not executable */
  }
  let sha256: string | null = null
  let built: Date | null = null
  try {
    sha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
    built = fs.statSync(file).mtime
  } catch {
    /* a link that leads nowhere, or a file this user cannot read */
  }
  const signature = run("codesign", ["-dv", "--verbose=2", file])
  const flags =
    signature.status === 0
      ? (/^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/im.exec(`${signature.stderr}\n${signature.stdout}`)?.[1] ??
        null)
      : null
  const listed = run("codesign", ["-d", "--entitlements", "-", file])
  const entitlements = listed.stdout.trim() !== ""
  const hardened = flags != null && flags.split(",").includes("runtime") && listed.status === 0 && !entitlements
  return { present: true, executable, flags, entitlements, hardened, sha256, built }
}

// ── the last-run note ────────────────────────────────────────────────────────────────────────────

export type Outcome = "ok" | "grant" | "unhardened" | "not-executable" | "no-folder" | "failed"
const OUTCOMES: readonly string[] = ["ok", "grant", "unhardened", "not-executable", "no-folder", "failed"]

/**
 * What the step leaves after a run or a refusal, for `dt doctor`. `summary` is the tool's one counts line and
 * `reason` the helper's own error line; no other line of a run is kept, because every other line may hold a
 * memo's title.
 */
export interface LastRun {
  at: string
  dry_run: boolean
  exit: number | null
  outcome: Outcome
  /** The checksum of the helper that was there for this run: a note about another helper proves nothing about this one. */
  helper_sha256: string | null
  summary: string | null
  reason: string | null
}

const COUNTS =
  /^voice memos since \d{4}-\d{2}-\d{2}: \d+ (?:copied|to copy), \d+ already copied, \d+ not downloaded(?= — into |$)/

/** The tool's counts line, or null for any other text. */
export const countsLine = (line: unknown): string | null =>
  typeof line === "string" && !/[\r\n]/.test(line) && COUNTS.test(line) ? line : null
/** Only the counts of a counts line ("… 2 copied, 0 already copied, 1 not downloaded"), without the folder it names. */
export const countsOf = (line: unknown): string | null =>
  countsLine(line) ? (COUNTS.exec(line as string)?.[0] ?? null) : null
const oneLine = (text: unknown): string | null =>
  typeof text === "string" && text !== "" && !/[\r\n]/.test(text) ? text.slice(0, 200) : null

export const lastRunFile = (home: string) =>
  path.join(home, ".local", "state", "dreamteamer", "voice-memos-last-run.json")

/**
 * The note, or null when there is none or it is not one: a missing, empty or corrupt file, a time that is not a
 * time, an outcome this package never writes. A note written before notes carried a checksum reads with
 * `helper_sha256: null`. Free text is not handed on: `summary` only when it is a counts line, `reason` only when
 * it is one line.
 */
export function readLastRun(home: string): LastRun | null {
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(lastRunFile(home), "utf8"))
  } catch {
    return null
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null
  const note = raw as Record<string, unknown>
  if (typeof note.at !== "string" || Number.isNaN(Date.parse(note.at))) return null
  if (typeof note.outcome !== "string" || !OUTCOMES.includes(note.outcome)) return null
  return {
    at: note.at,
    dry_run: note.dry_run === true,
    exit: Number.isInteger(note.exit) ? (note.exit as number) : null,
    outcome: note.outcome as Outcome,
    helper_sha256:
      typeof note.helper_sha256 === "string" && /^[0-9a-f]{64}$/.test(note.helper_sha256) ? note.helper_sha256 : null,
    summary: countsLine(note.summary),
    reason: oneLine(note.reason),
  }
}

/** Writes the note whole: to a `.part` name first, then renamed, so a reader never sees half of one. */
export function writeLastRun(home: string, record: LastRun): string {
  const file = lastRunFile(home)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.part`, JSON.stringify(record, null, "\t") + "\n")
  fs.renameSync(`${file}.part`, file)
  return file
}
