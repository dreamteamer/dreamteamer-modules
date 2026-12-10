// One intake Mac per workspace (spec 11). `voice-memos-intake.json` at the workspace root, committed and pushed by a
// person like any file of the repo, names the Mac that copies and files this workspace's memos:
//
//   { "holder": { "mac", "name", "since", "by" } | null,
//     "previous": { "mac", "name", "until", "how": "switched off" | "taken over" } }
//
// No file, or `holder: null`: every Mac copies by hand, as in Release 1. The file names no person, path, folder or
// memo unless the person typed it (the Mac's name is `<hw.model> <four hex digits>` by default, machine.ts).
// What the step read is kept in C/state/<key>/intake-seen.json, the one copy of it the agent's tick can read: the
// tick cannot read the workspace (spec 3, the consent prompt).
import fs from "node:fs"
import path from "node:path"
import { home as homeOf, workspaceFiles } from "./paths.ts"
import type { MachineState } from "./machine.ts"

export const INTAKE_FILE = "voice-memos-intake.json"
export const BY = "dt-voice-memos 0.4.0"

export interface Holder {
  mac: string
  name: string
  since: string
  by: string
}
export interface Previous {
  mac: string
  name: string
  until: string
  how: "switched off" | "taken over"
}
export interface Intake {
  holder: Holder | null
  previous?: Previous | null
}
export type IntakeRead = { state: "none" } | { state: "ok"; intake: Intake } | { state: "unreadable"; reason: string }

const str = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200
const isHolder = (h: any): h is Holder => h && typeof h === "object" && str(h.mac) && typeof h.name === "string"
const isPrevious = (p: any): p is Previous =>
  p &&
  typeof p === "object" &&
  str(p.mac) &&
  typeof p.name === "string" &&
  str(p.until) &&
  !Number.isNaN(Date.parse(p.until)) &&
  (p.how === "switched off" || p.how === "taken over")

export const intakeFile = (root: string) => path.join(root, INTAKE_FILE)

/** The intake file of the workspace at `root`: none, read, or there and not readable (the step's exit 7). */
export function readIntake(root: string): IntakeRead {
  let text: string
  try {
    text = fs.readFileSync(intakeFile(root), "utf8")
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === "ENOENT" ? { state: "none" } : { state: "unreadable", reason: `cannot be opened (${code})` }
  }
  let o: any
  try {
    o = JSON.parse(text.replace(/^\uFEFF/, ""))
  } catch {
    return { state: "unreadable", reason: "not JSON (a merge conflict left in it?)" }
  }
  if (!o || typeof o !== "object" || Array.isArray(o) || !("holder" in o))
    return { state: "unreadable", reason: "it has no holder field" }
  if (o.holder !== null && !isHolder(o.holder)) return { state: "unreadable", reason: "its holder is not a Mac" }
  if (o.previous != null && !isPrevious(o.previous))
    return { state: "unreadable", reason: "its previous holder is not a Mac with an instant" }
  return {
    state: "ok",
    intake: {
      holder:
        o.holder === null ? null : { ...o.holder, since: String(o.holder.since ?? ""), by: String(o.holder.by ?? "") },
      previous: o.previous ?? null,
    },
  }
}

/**
 * Write the intake file: `holder` (this Mac) takes intake, or null releases it. When another Mac held it, that Mac
 * goes into `previous` with `how` (`taken over` for `auto on --take-over`, `switched off` for `auto off`), and
 * `until` now; a Mac that already holds intake keeps its `since`. The file is written whole (a `.part`, a rename).
 */
export function writeIntake(
  root: string,
  holder: { mac: string; name: string } | null,
  how: "switched off" | "taken over",
  { now = Date.now }: { now?: () => number } = {}
): Intake {
  const read = readIntake(root)
  const was = read.state === "ok" ? read.intake : { holder: null, previous: null }
  const instant = new Date(now()).toISOString()
  let next: Intake
  if (holder === null) {
    next = was.holder
      ? {
          holder: null,
          previous: { mac: was.holder.mac, name: was.holder.name, until: instant, how: "switched off" },
        }
      : { holder: null, previous: was.previous ?? null }
  } else if (was.holder && was.holder.mac === holder.mac) {
    next = { holder: { ...was.holder, name: holder.name, by: BY }, previous: was.previous ?? null }
  } else {
    next = {
      holder: { mac: holder.mac, name: holder.name, since: instant, by: BY },
      previous: was.holder
        ? { mac: was.holder.mac, name: was.holder.name, until: instant, how }
        : (was.previous ?? null),
    }
  }
  const file = intakeFile(root)
  const part = `${file}.part`
  fs.writeFileSync(part, JSON.stringify(next, null, 2) + "\n")
  fs.renameSync(part, file)
  return next
}

/** Who holds intake as this Mac sees it: this Mac, another Mac, nobody; and whether C came from another Mac (11.1). */
export function whoHolds(
  read: IntakeRead,
  machine: MachineState | null
): { holds: "this" | "other" | "none" | "unreadable"; holder: Holder | null; foreign: boolean } {
  const foreign = !!machine?.foreign
  if (read.state === "unreadable") return { holds: "unreadable", holder: null, foreign }
  const holder = read.state === "ok" ? read.intake.holder : null
  if (!holder) return { holds: "none", holder: null, foreign }
  return { holds: machine && holder.mac === machine.id ? "this" : "other", holder, foreign }
}

export interface Seen {
  instant: string
  state: IntakeRead["state"]
  holder: { mac: string; name: string; since: string } | null
  previous_until: string | null
}

/** What the step read, for the tick (12.3): C/state/<key>/intake-seen.json, written whole. */
export function writeSeen(key: string, read: IntakeRead, h: string = homeOf(), now: () => number = Date.now): Seen {
  const files = workspaceFiles(key, h)
  const intake = read.state === "ok" ? read.intake : null
  const seen: Seen = {
    instant: new Date(now()).toISOString(),
    state: read.state,
    holder: intake?.holder ? { mac: intake.holder.mac, name: intake.holder.name, since: intake.holder.since } : null,
    previous_until: intake?.previous?.until ?? null,
  }
  fs.mkdirSync(files.dir, { recursive: true, mode: 0o700 })
  const part = `${files.intakeSeen}.part`
  fs.writeFileSync(part, JSON.stringify(seen, null, 2) + "\n", { mode: 0o600 })
  fs.renameSync(part, files.intakeSeen)
  return seen
}

/** The last intake-seen.json, or null. */
export function readSeen(key: string, h: string = homeOf()): Seen | null {
  try {
    const o = JSON.parse(fs.readFileSync(workspaceFiles(key, h).intakeSeen, "utf8"))
    return o && typeof o === "object" ? o : null
  } catch {
    return null
  }
}
