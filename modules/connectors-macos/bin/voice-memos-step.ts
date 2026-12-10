#!/usr/bin/env node
// The Voice Memos step: what /fetch-voice-memos runs, and so the first thing /process-new-meetings does (spec 10.1).
//
//   dt run @dreamteamer/connectors-macos voice-memos-step [--dry-run] [--since YYYY-MM-DD]
//
// 1. Off a Mac, or with no helper placed: one `voice memos: skipped — <reason>` line, exit 0, nothing written.
//    A placed helper that is not the one this package pins is refused (exit 4) and never started.
// 2. Reads `voice-memos-intake.json` (spec 11) and writes what it read to `intake-seen.json`, the copy the agent's
//    tick can read. A file that cannot be read stops the step: exit 7, nothing copied or filed.
// 3. When the file names ANOTHER Mac, or this Mac's state came from another Mac (11.1): copies nothing, files
//    nothing, starts no helper, says so with the fixes, counts what this Mac's spool holds. Exit 0.
// 4. Otherwise: one run of the copy engine (`runCopy`, role `step`), then, under the Mac's lock, the filing of this
//    workspace's spool into the recordings inbox (lib/voiceMemos/filing.ts).
// 5. Prints one line of counts, the folder (`folder: Meetings`, `folder: <name>`, `folder: every folder`) and the
//    state of the automatic intake, never a title; when the agent reads another folder than the setting says, the
//    mismatch line of spec 23.4; when the scope widened, how many earlier memos were left for --since; and, when the
//    baseline holds memos nobody copied, how a person copies those; after intake moved here, how many it leaves to
//    the previous intake Mac (started before its `until`, not copied here), that Mac's name and both ways to file
//    them. The mismatch lines come before the counts.
//    The filing judges each spool item's title against the marker this step reads (process, then .env), not the
//    one the agent was given: a memo the agent spooled under an older marker is removed unfiled and counted
//    `personal left out` (9.7, acceptance line 8).
//
// Exit codes: 0 · 2 usage · 3 the helper's read was refused, or the run failed · 4 the helper is not usable ·
// 5 the folder setting is refused, or no such folder · 6 the folder is held by another workspace on this Mac ·
// 7 the intake file cannot be read. No exit of this step is a reason to stop the pipeline: the caller says what it
// printed and goes on with the inbox as it is.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { findWorkspace } from "../lib/findWorkspace.ts"
import {
  FOLDER_SETTING,
  MAX_FOLDER_NAME,
  chosenFolder,
  describeFolder,
  folderMismatch,
  STAR_FOLDER_LINE,
} from "../lib/voiceMemos/folder.ts"
import { home as homeOf, layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"
import {
  DEFAULT_FOLDER,
  pinnedSha256,
  placedHelper,
  runCopy,
  type Outcome,
  type RunNote,
} from "../lib/voiceMemos/engine.ts"
import { fileSpool, inboxRoot, spoolCount, spoolCounts, type Filing } from "../lib/voiceMemos/filing.ts"
import { INTAKE_FILE, readIntake, whoHolds, writeSeen } from "../lib/voiceMemos/intake.ts"
import { acquire } from "../lib/voiceMemos/lock.ts"
import { findLegacy } from "../lib/voiceMemos/legacy.ts"
import { markerMismatch, markerOrNull } from "../lib/voiceMemos/personal.ts"
import { machineState, readHardwareId, type HardwareReader } from "../lib/voiceMemos/machine.ts"
import type { Launcher } from "../lib/voiceMemos/launcher.ts"
import { errorLine } from "../lib/voiceMemos/errors.ts"
import { NoEngine } from "../lib/voiceMemos/layers.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

/** The step's own flags: `--dry-run` and a person's `--since <day>`. Release 1's `--folder` is gone (10.1). */
export function parseArgs(argv: string[]): { dryRun: boolean; since: string | null } {
  let dryRun = false
  let since: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") dryRun = true
    else if (a === "--since") {
      const v = argv[i + 1]
      if (v == null || v.startsWith("--")) throw new Error(`${a} needs a value`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("--since takes YYYY-MM-DD")
      since = v
      i++
    } else if (a === "--folder")
      throw new Error(
        `unknown argument: --folder is gone in 0.4.0; the folder is the workspace's setting, ${FOLDER_SETTING} (default ${DEFAULT_FOLDER})`
      )
    else throw new Error(`unknown argument: ${a}`)
  }
  return { dryRun, since }
}

/** The step's exit code for an engine outcome. */
export function exitFor(outcome: Outcome): number {
  switch (outcome) {
    case "ok":
    case "busy":
      return 0
    case "refused":
    case "failed":
    case "lock-unreadable":
      return 3
    case "no-helper":
    case "helper-differs":
      return 4
    case "no-folder":
    case "bad-folder":
      return 5
    case "folder-held":
      return 6
  }
}

export interface Plan {
  run: boolean
  skipped: boolean
  refused: boolean
  reason: string | null
  fix: string | null
  /** the placed helper's path; null off a Mac, where none is looked at */
  helper: string | null
}

/** Where the step runs, before anything is read: skipped (not a Mac, no helper placed), refused (another helper), or run. */
export function plan({ platform, home, pinned }: { platform: string; home: string; pinned: string | null }): Plan {
  const none: Plan = { run: false, skipped: false, refused: false, reason: null, fix: null, helper: null }
  if (platform !== "darwin")
    return { ...none, skipped: true, reason: "not a Mac: Apple Voice Memos are copied on macOS only" }
  const helper = layout(home).helper
  const state = placedHelper(home, pinned)
  if (state === "missing")
    return {
      ...none,
      skipped: true,
      helper,
      reason: `the Voice Memos helper is not placed on this Mac (${helper}); a person sets it up once, in a terminal: npx dt-voice-memos setup, then its Full Disk Access grant (the importing-voice-memos skill has the steps)`,
    }
  if (state === "differs")
    return {
      ...none,
      refused: true,
      helper,
      reason: `the Voice Memos helper at ${helper} is not the one this package pins`,
      fix: "a person, in a terminal of their own (a session never runs it): npx dt-voice-memos setup",
    }
  return { ...none, run: true, helper }
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

function writeWhole(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const part = `${file}.part`
  fs.writeFileSync(part, text, { mode: 0o600 })
  fs.renameSync(part, file)
}

/** The step's half of the note: the engine's note with the filing's counts and the exit code beside it. */
function writeStepNote(file: string, note: RunNote, filing: Filing | { to_file: number } | null, exit: number) {
  writeWhole(file, JSON.stringify({ ...note, filing, exit }, null, 2) + "\n")
}

/** The outcomes after which the spool is still filed: the run took the lock, whatever the helper said. */
const FILE_ON: Outcome[] = ["ok", "refused", "failed", "no-folder"]

export interface MainOptions {
  argv?: string[]
  platform?: string
  env?: Env
  home?: string
  cwd?: string
  out?: Sink
  err?: Sink
  /** a test's stand-in; by default the shipped launcher starts the placed helper through launchd */
  launcher?: Launcher
  /** the helper's pinned sha256 (helper.lock.json by default) */
  pinned?: string | null
  hardware?: HardwareReader
  now?: () => number
  /** how long the step waits for a live lock (120 s) */
  waitMs?: number
  /** called at each named point of the copy run (a test's failure points) */
  at?: (point: string) => void
}

export async function main(o: MainOptions = {}): Promise<number> {
  const env = o.env ?? process.env
  const platform = o.platform ?? process.platform
  const cwd = o.cwd ?? process.cwd()
  const out = o.out ?? process.stdout
  const err = o.err ?? process.stderr
  const now = o.now ?? Date.now
  let args: { dryRun: boolean; since: string | null }
  try {
    args = parseArgs(o.argv ?? process.argv.slice(2))
  } catch (e) {
    err.write(`voice-memos-step: ${(e as Error).message}\n`)
    return 2
  }
  if (platform !== "darwin") {
    out.write(`voice memos: skipped — not a Mac: Apple Voice Memos are copied on macOS only\n`)
    return 0
  }
  const home = o.home ?? homeOf(env)
  const pinned = o.pinned === undefined ? pinnedSha256() : o.pinned
  const p = plan({ platform, home, pinned })
  if (p.skipped) {
    out.write(`voice memos: skipped — ${p.reason}\n`)
    return 0
  }
  const root = env.DT_WORKSPACE || findWorkspace(cwd) || cwd
  const key = workspaceKey(root)
  const files = workspaceFiles(key, home)
  if (p.refused) {
    out.write(`voice memos: refused — ${p.reason}; nothing was started. The fix: ${p.fix}\n`)
    writeWhole(
      files.lastRun,
      JSON.stringify(
        { instant: new Date(now()).toISOString(), role: "step", outcome: "helper-differs", exit: 4 },
        null,
        2
      ) + "\n"
    )
    return 4
  }

  // the intake file (11): what it says, kept for the tick
  const read = readIntake(root)
  writeSeen(key, read, home, now)
  if (read.state === "unreadable") {
    err.write(
      `voice memos: ${INTAKE_FILE} cannot be read (${read.reason}), so this Mac copies and files nothing; a person repairs the file (git shows a conflict in it?) and runs again. The pipeline goes on with the inbox as it is.\n`
    )
    return 7
  }
  const machine = machineState(home, o.hardware ?? readHardwareId)
  const who = whoHolds(read, machine)
  const agent = readJSON<{ on?: unknown; folder?: unknown; marker?: unknown }>(files.auto, {})
  const autoOn = agent.on === true
  const setting = chosenFolder({ env, root })
  const autoLine = `folder: ${describeFolder(setting)} · automatic intake: ${autoOn ? "on" : "off"} here`
  const mismatch = autoOn && typeof agent.folder === "string" ? folderMismatch(agent.folder, setting) : null
  const marker = markerOrNull(env, root)
  const markerDiffers = autoOn ? markerMismatch(agent.marker, marker) : null
  const agentFolder = () => {
    if (mismatch) out.write(`voice memos: ${mismatch}\n`)
    if (markerDiffers) out.write(`voice memos: ${markerDiffers}\n`)
  }
  const waiting = spoolCount(key, home)

  if (who.foreign) {
    out.write(
      `voice memos: blocked: this Mac's state came from another Mac (a migration or a restore), so this Mac copies and files nothing; a person fixes it: npx dt-voice-memos auto on --take-over here, or npx dt-voice-memos auto off on the other Mac\n`
    )
    if (waiting > 0) out.write(`voice memos: ${waiting} in this Mac's spool wait, not filed\n`)
    return 0
  }
  if (who.holds === "other") {
    out.write(`voice memos: intake is held by ${who.holder?.name || "another Mac"}; this Mac copies nothing\n`)
    if (autoOn)
      out.write(
        `voice memos: automatic intake is on here too: a person switches it off here: npx dt-voice-memos auto off\n`
      )
    if (waiting > 0)
      out.write(
        `voice memos: ${waiting} copied while this Mac held intake wait in its spool, filed only where intake is held: a person runs npx dt-voice-memos auto on --take-over here, or npx dt-voice-memos spool discard\n`
      )
    return 0
  }

  const inbox = inboxRoot({ env, root })
  if (!inbox) {
    err.write(
      `voice memos: no recordings inbox: set INBOX_FOLDERS in the workspace's .env (or VOICE_MEMOS_INBOX); nothing was copied\n`
    )
    return 2
  }

  const previous = read.state === "ok" ? read.intake.previous : null
  const previousMac = previous
    ? `${previous.name || previous.mac}${machine && previous.mac === machine.id ? " (this Mac)" : ""}`
    : null
  let note: RunNote
  try {
    note = await runCopy({
      workspace: root,
      role: "step",
      dryRun: args.dryRun,
      since: args.since ?? undefined,
      now,
      launcher: o.launcher,
      home,
      env,
      pinned,
      previousUntil: (read.state === "ok" && read.intake.previous?.until) || undefined,
      waitMs: o.waitMs,
      at: o.at,
      legacyList: findLegacy({ env, root, home }).lists.map(f => f.path),
    })
  } catch (e) {
    err.write(`voice-memos-step: ${errorLine(e)}\n`)
    return 2
  }
  let code = exitFor(note.outcome)
  const c = note.counts
  const notYet = c.unsettled + c.absent

  if (args.dryRun) {
    if (note.outcome !== "ok") return explain(err, note, home, code, autoLine)
    const would = marker === null ? { to_file: waiting, personal: 0 } : spoolCounts(key, marker, home)
    writeStepNote(files.lastRun, note, { to_file: would.to_file }, code)
    agentFolder()
    out.write(
      `voice memos (dry run): ${c.copied} to copy, ${would.to_file} to file, ${notYet} still being recorded or not synced, ${c.personal + would.personal} personal left out · ${autoLine}\n`
    )
    beforeIntake(out, note, previousMac)
    return code
  }

  let filing: Filing | null = null
  // the mismatch lines before anything is filed
  if (FILE_ON.includes(note.outcome)) agentFolder()
  if (FILE_ON.includes(note.outcome) && marker !== null) {
    const lock = await acquire("step", key, { waitMs: o.waitMs ?? 120_000, home })
    if (lock) {
      try {
        filing = fileSpool(root, { inbox, lock, marker, home, now, env })
      } finally {
        lock.release()
      }
    }
  }
  if (note.outcome !== "bad-folder" && note.outcome !== "no-helper")
    try {
      writeStepNote(files.lastRun, note, filing, code)
    } catch {
      // a note that cannot be written (a full disk) does not stop the counts line
    }
  if (filing) {
    const again = c.disagreed + filing.disagreed
    out.write(
      `voice memos: ${filing.filed} filed into the inbox, ${notYet} still being recorded or not synced, ${c.personal + filing.personal} personal left out, ${filing.held} held` +
        (again > 0 ? `, ${again} to copy again` : "") +
        ` · ${autoLine}\n`
    )
    beforeIntake(out, note, previousMac)
    if (filing.waiting_ffmpeg > 0)
      out.write(
        `voice memos: ${filing.waiting_ffmpeg} wait in this Mac's spool for ffmpeg and ffprobe, which filing needs and this step cannot start (not on its PATH): install them (brew install ffmpeg) and run again; nothing is copied again\n`
      )
    if (filing.stopped) {
      err.write(
        `voice memos: the filing stopped (${filing.stopped.error}) while filing into ${filing.stopped.folder}: a folder that cannot be written, or a full disk; what was not filed waits in this Mac's spool, and the next step files it. The pipeline goes on with the inbox as it is.\n`
      )
      if (code === 0) code = 3
    }
  }
  if (note.outcome !== "ok") return explain(err, note, home, code, autoLine)
  if (!filing) {
    out.write(
      `voice memos: ${c.copied} copied; the spool is filed by the next step (the lock was held) · ${autoLine}\n`
    )
  }
  return code
}

function beforeIntake(out: Sink, note: RunNote, previousMac: string | null) {
  const skipped = note.legacy_skipped ?? 0
  if (skipped > 0)
    out.write(
      `voice memos: ${skipped} ${skipped === 1 ? "line" : "lines"} of 0.2.0's list could not be read and ${skipped === 1 ? "was" : "were"} not carried over; a memo such a line named that is still in the folder went into the baseline, so it is not copied again\n`
    )
  if (note.widened)
    out.write(
      `voice memos: folder changed: ${note.widened.left} earlier memos left for --since (npx dt-voice-memos --since <YYYY-MM-DD> copies those started on or after that day)\n`
    )
  const n = note.counts.before_intake
  if (n > 0)
    out.write(
      `voice memos: ${n} in ${describeFolder(note.folder)} from before intake started here: npx dt-voice-memos --since <YYYY-MM-DD> copies those started on or after that day\n`
    )
  // 9.4: those started before the previous holder's `until` are left to that Mac, which may have filed them; a count,
  // never a title, while this workspace's copied list does not hold them
  const left = note.left_to_previous ?? 0
  if (left > 0)
    out.write(
      `voice memos: ${left} in ${describeFolder(note.folder)} from before intake moved here ${left === 1 ? "is" : "are"} left to the previous intake Mac ${previousMac || "(unnamed)"}, which may have filed ${left === 1 ? "it" : "them"}: to file what it copied, run /fetch-voice-memos there, which names what waits in its spool and how to file it; if that Mac is gone, npx dt-voice-memos --since <YYYY-MM-DD> here copies those started on or after that day\n`
    )
}

/** One line for a run that is not ok, with its fix; the code passes through. */
function explain(err: Sink, note: RunNote, home: string, code: number, autoLine: string): number {
  const goesOn = "The pipeline goes on with the inbox as it is."
  switch (note.outcome) {
    case "busy":
      err.write(
        `voice memos: another copy holds this Mac's lock; nothing was copied or filed this time · ${autoLine}\n`
      )
      break
    case "lock-unreadable":
      err.write(
        `voice memos: this Mac's lock folder ${note.lock ?? layout(home).lock} cannot be read (its permissions were changed?), so nothing was copied or filed; a person removes that folder (no run is using it: none can read it) and runs again. ${goesOn}\n`
      )
      break
    case "refused":
      err.write(
        `voice memos: the helper did not read the store: its read was refused, most often because its Full Disk Access grant is missing or no longer covers it; a person grants it to ${layout(home).helper} and to nothing else (if its entry is already listed and on, switch it off and on), then runs again. ${goesOn}\n`
      )
      break
    case "failed":
      err.write(
        /ENOSPC/.test(note.reason ?? "")
          ? `voice memos: the copy stopped (${note.reason}): the volume that holds ${layout(home).c} is full; a person makes free space on it and runs again, and what was not copied is copied then. ${goesOn}\n`
          : `voice memos: the copy failed (${note.reason ?? "unknown"}). ${goesOn}\n`
      )
      break
    case "no-folder":
      err.write(
        `voice memos: no Voice Memos folder has the name ${FOLDER_SETTING} gives (${JSON.stringify(note.folder)}; default ${DEFAULT_FOLDER}, and * for every folder), so nothing was copied; set it to a folder's name exactly as the Voice Memos app shows it${note.star_folder === true ? ` (${STAR_FOLDER_LINE})` : ""}. ${goesOn}\n`
      )
      break
    case "bad-folder":
      err.write(
        `voice memos: ${FOLDER_SETTING} is not a folder name the helper takes (1 to ${MAX_FOLDER_NAME} characters, no control character), so nothing was read and no helper was started. ${goesOn}\n`
      )
      break
    case "folder-held":
      err.write(
        `voice memos: the Voice Memos folder ${describeFolder(note.folder)} overlaps one held by the workspace ${note.holder?.name ?? note.holder?.key ?? "another"} on this Mac (one workspace reads a folder here), so this workspace copies nothing; a person frees it, in that workspace: npx dt-voice-memos folder release. ${goesOn}\n`
      )
      break
    case "no-helper":
    case "helper-differs":
      err.write(
        `voice memos: the Voice Memos helper is missing or not the one this package pins; nothing was started. A person: npx dt-voice-memos setup. ${goesOn}\n`
      )
      break
  }
  return code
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
      // no engine to read the settings through (cr-dt-012 h10): one line saying how to install it, and nothing copied
      if (e instanceof NoEngine) {
        process.stderr.write(`voice memos: ${e.message.split("\n")[0]}; nothing was copied\n`)
        process.exit(2)
      }
      // never the error's message or stack: an fs error's path can hold a memo's title (line 10)
      process.stderr.write(`voice-memos-step: stopped by an error (${errorLine(e)})\n`)
      process.exit(1)
    }
  )
}
