// The steps of `dt notes sync`, each of which `dt notes <step>` also runs alone. What is left to do is read from the
// Notes themselves, so a run that died needs no record of its own: the next one finds the same work.
import fs from "node:fs"
import path from "node:path"
import type { Workspace } from "dreamteamer"
import { type Api } from "./engine.ts"
import { audioFile, type Settings } from "./settings.ts"
import { archive, markOf, onPath, readAudio, sha256, toTrash, walk } from "./files.ts"
import { notReady, sweep, transcribe as runTranscriber } from "./transcriber.ts"
import { archivePath, planImport, type AudioFile, type Fields, type NoteRow, type Plan } from "../lib/import.ts"
import { durationMs, match, unmatched, type Call } from "../lib/match.ts"
import { doneChanges, failedChanges, recount, skip, speakersFor } from "../lib/transcript.ts"
import { localDay } from "../lib/names.ts"
import { tagsFor } from "../lib/tags.ts"

export interface Run {
  ws: Workspace
  store: InstanceType<Api["Store"]>
  settings: Settings
  dryRun: boolean
  /** ids of the Notes this run wrote */
  wrote: Set<string>
  /** lines for the person: counts and reasons, never a title or a file name */
  say: (line: string) => void
  failed: number
  /** whether the records that could not be read were said once already */
  toldUnread?: boolean
}

/** Why the engine refused a write, in words that hold no title: the fields it named, else the kind of error. */
export function whyNot(e: unknown): string {
  const text = String((e as Error)?.message ?? e)
  const fields = [...new Set([...text.matchAll(/^\s*field ([\w.]+)/gm)].map(m => m[1]))]
  return fields.length
    ? `its ${fields.join(", ")} was refused`
    : ((e as NodeJS.ErrnoException)?.code ?? "the engine refused it")
}

/** A collection's records. One that cannot be read (broken by hand, gone since it was listed) is left out and counted. */
export function rowsOf(r: Run, collection: string): NoteRow[] {
  try {
    return [...r.store.readAll(collection)] as NoteRow[]
  } catch {
    const rows: NoteRow[] = []
    let unread = 0
    for (const id of r.store.ids(collection).keys())
      try {
        rows.push({ id, fields: r.store.read(collection, id).fields as Fields })
      } catch {
        unread++
      }
    if (unread && !r.toldUnread) {
      r.toldUnread = true
      r.failed++
      r.say(`  ${unread} of the records could not be read and were left out: dt check names them`)
    }
    return rows
  }
}
export const notesOf = (r: Run) => rowsOf(r, "notes")
export const has = (r: Run, collection: string) => {
  try {
    return !!r.store.descriptor(collection)
  } catch {
    return false
  }
}
export const counted = (reasons: string[]) => {
  const n = new Map<string, number>()
  for (const why of reasons) n.set(why, (n.get(why) ?? 0) + 1)
  return [...n].map(([why, k]) => `${why} ${k}`).join(", ")
}

function write(r: Run, id: string, changes: Fields): boolean {
  try {
    r.store.set("notes", id, changes)
    r.wrote.add(id)
    return true
  } catch (e) {
    r.failed++
    r.say(`  a Note was not written: ${whyNot(e)}`)
    return false
  }
}

/** Every inbox file and what becomes of it; the files and folders that could not be read; and what stops all of it. */
export function inboxPlan(r: Run, { files, anyway = false }: { files?: string[]; anyway?: boolean } = {}) {
  const notes = notesOf(r)
  const known = new Set(notes.map(n => n.fields.fingerprint))
  const shut: string[] = []
  const paths = files ?? [...new Set(r.settings.inboxes.flatMap(i => i.folders.flatMap(f => walk(f, shut))))]
  const read: AudioFile[] = []
  const unread: string[] = []
  for (const p of paths)
    try {
      read.push(readAudio(p, Date.now(), sha => known.has(`sha256:${sha}`)))
    } catch {
      unread.push(p) // not ours to read, not downloaded, or moved since it was listed
    }
  const archived = (id: string, file: AudioFile) => {
    const at = r.settings.filesFolder && path.join(r.settings.filesFolder, archivePath(id, file.path))
    return !!at && fs.existsSync(at) && sha256(at) !== file.sha
  }
  const { marker, minSeconds } = r.settings
  const plans = planImport(read, notes, { marker, minSeconds, named: !!files, anyway, archived })
  const stop = !plans.length
    ? null
    : !onPath("ffprobe")
      ? "ffprobe is not on PATH (it comes with ffmpeg), so no length can be read"
      : plans.some(p => p.action === "import") && !r.settings.filesFolder
        ? "FILES_FOLDER is not a folder on this machine"
        : null
  return { plans, unread, shut, stop }
}

const rootOf = (r: Run, file: string) =>
  r.settings.inboxes.find(i => i.folders.some(f => file.startsWith(f + path.sep)))?.root

/** Let an original go once its copy is proved, unless it changed since it was read or stands outside every inbox. */
function release(r: Run, file: AudioFile) {
  const root = rootOf(r, file.path)
  if (!root || markOf(fs.statSync(file.path)) !== file.mark) return
  try {
    toTrash(file.path, root)
  } catch {
    r.failed++
    r.say("  a recording was filed, and its original could not be moved to trash/: it is a spare copy in the inbox")
  }
}

export function importStep(r: Run, { plans, unread, shut, stop }: ReturnType<typeof inboxPlan>): void {
  if (!r.settings.inboxes.length) {
    r.say(
      `notes import: ${r.settings.missingRoots ? "no INBOX_FOLDERS folder is on this machine" : "INBOX_FOLDERS is not set"}`
    )
    if (!plans.length) return
  }
  const todo = plans.filter(p => p.action === "import")
  if (stop) {
    if (!r.dryRun) r.failed++
    r.say(`notes import: ${plans.length} in the inbox and nothing filed: ${stop}`)
    return
  }
  let filed = 0
  const stay: string[] = plans.flatMap(p => (p.action === "duplicate" ? ["the same file twice"] : []))
  for (const _ of unread) stay.push("could not be read")
  for (const p of r.dryRun ? [] : plans) {
    if (p.action === "known") {
      // dropped again, or a run died after it filed this one: its archived copy is proved, or put back, and it goes
      const kept = /^\$\{env:FILES_FOLDER\}\/(.+)$/.exec(String(p.note.fields.audio ?? ""))?.[1]
      const at = kept
        ? r.settings.filesFolder && path.join(r.settings.filesFolder, kept)
        : audioFile(p.note.fields.audio, r.settings)
      if (at && archive(p.file.path, at, p.file.sha) === null) release(r, p.file)
      else stay.push("a Note has it, and its archived copy is not the same")
    }
    if (p.action !== "import") continue
    const refused = archive(p.file.path, path.join(r.settings.filesFolder, archivePath(p.id, p.file.path)), p.file.sha)
    if (refused) {
      stay.push(refused)
      r.failed++
      continue
    }
    try {
      r.store.add("notes", p.fields, { id: p.id })
    } catch (e) {
      r.failed++
      r.say(`  a Note was not written: ${whyNot(e)}`)
      continue // the archived copy stays: the next run takes it as its own
    }
    r.wrote.add(p.id)
    filed++
    release(r, p.file)
  }
  const held = counted(plans.flatMap(p => (p.action === "held" ? [p.why] : [])))
  const arriving = plans.filter(p => p.action === "arriving").length
  r.say(
    `notes import: ${plans.length + unread.length} in the inbox · ${r.dryRun ? `would file ${todo.length}` : `filed ${filed}`}` +
      (arriving ? ` · still arriving ${arriving} (changed in the last minute: run it again)` : "") +
      (held ? ` · left for you: ${held}` : "") +
      (stay.length ? ` · left where it is: ${counted(stay)}` : "") +
      (shut.length ? ` · folders that could not be opened: ${shut.length}` : "")
  )
  if (shut.length) r.failed++
}

/** Every call a recording can be of, by id: not one that was cancelled or that the calendar's owner declined. */
export function callsOf(r: Run): Map<string, Call> {
  const out = new Map<string, Call>()
  if (!has(r, "conversations")) return out
  for (const { id, fields } of rowsOf(r, "conversations"))
    if (
      fields.channel === "meeting" &&
      fields.event?.status !== "cancelled" &&
      !(fields.attendees ?? []).some((a: Fields) => a?.self && a.response === "declined")
    )
      out.set(id, { ...fields, id } as Call)
  return out
}
const callOf = (f: Fields, calls: Map<string, Call>) =>
  (f.conversations ?? []).map((c: string) => calls.get(c.replace(/^conversations\//, ""))).find(Boolean) as
    Call | undefined

export function matchStep(r: Run, only?: string[]): void {
  if (!has(r, "conversations")) {
    r.say("notes match: no calls here (@dreamteamer/conversations is not installed)")
    return
  }
  const calls = [...callsOf(r).values()]
  const said: string[] = []
  let linked = 0
  for (const { id, fields } of notesOf(r)) {
    if (only && !only.includes(id)) continue
    // a link a person made is kept in mind, so that taking it off is not an invitation to guess
    if (fields.audio && fields.conversations?.length && !fields.sync?.matched && !r.dryRun)
      write(r, id, { sync: { ...(fields.sync ?? {}), match: "linked", matched: fields.conversations[0] } })
    if (!unmatched(fields)) continue
    const found = match(fields, calls)
    if ("call" in found) {
      linked++
      const ref = `conversations/${found.call}`
      if (!r.dryRun)
        write(r, id, { conversations: [ref], sync: { ...(fields.sync ?? {}), match: "linked", matched: ref } })
    } else {
      said.push(found.none)
      if (!r.dryRun && fields.sync?.match !== found.none)
        write(r, id, { sync: { ...(fields.sync ?? {}), match: found.none } })
    }
  }
  r.say(
    `notes match: ${r.dryRun ? "would link" : "linked"} ${linked}${said.length ? ` · not linked: ${counted(said)}` : ""}`
  )
}

export interface TranscribeOptions {
  only?: string[]
  redo?: boolean
  speakers?: number
  language?: string
}
/** A recording the transcriber stopped on this often is tried again only once it has read another in the same run. */
export const STOPS = 3

/** What a new transcript is made from or replaces on a Note. */
const TRANSCRIPT = ["audio", "content", "speakers", "transcription", "transcription_info"]
/** A Note's fields as they are now, or null when it is gone. */
function readNote(r: Run, id: string): Fields | null {
  try {
    return r.store.read("notes", id).fields as Fields
  } catch {
    return null
  }
}
/** The Note as it is now, or why what the transcriber said of `before` is not written on it: a person may have removed
 *  it meanwhile, corrected its text, named a voice or left a remark on its transcript. */
function unchanged(r: Run, id: string, before: Fields): Fields | string {
  const now = readNote(r, id)
  if (!now) return "it was removed while it was transcribed"
  const same = TRANSCRIPT.every(k => JSON.stringify(now[k] ?? null) === JSON.stringify(before[k] ?? null))
  return same ? now : "it changed while it was transcribed"
}

export function transcribeStep(r: Run, { only, redo = false, speakers, language }: TranscribeOptions = {}): void {
  const calls = callsOf(r)
  const skipped: string[] = []
  const todo: { id: string; fields: Fields; audio: string; again: boolean; stops: number }[] = []
  for (const { id, fields } of notesOf(r)) {
    if (only && !only.includes(id)) continue
    const again = !only && recount(fields, callOf(fields, calls))
    const why = skip(fields, { redo: (redo && !!only) || again })
    if (why) {
      if (only || (fields.transcription === "pending" && why !== "no audio")) skipped.push(why)
      continue
    }
    const audio = audioFile(fields.audio, r.settings)
    if (audio) todo.push({ id, fields, audio, again, stops: only ? 0 : (fields.sync?.stops ?? 0) })
    else skipped.push("its audio is not on this machine")
  }
  const minutes = Math.round(todo.reduce((sum, t) => sum + durationMs(t.fields.duration), 0) / 60_000)
  const rest = () => (skipped.length ? ` · not run: ${counted(skipped)}` : "")
  if (r.dryRun) return r.say(`notes transcribe: would transcribe ${todo.length} (${minutes} minutes of audio)${rest()}`)
  sweep(r.ws.root, r.settings)
  const stop = todo.length ? notReady(r.ws.root, r.settings) : null
  if (stop) return r.say(`notes transcribe: ${todo.length} waiting, and this machine cannot yet: ${stop}`)
  // what was never tried goes first, so a recording that stops the transcriber holds up nothing that came after it
  todo.sort((a, b) => a.stops - b.stops || Date.parse(a.fields.recorded_at) - Date.parse(b.fields.recorded_at))
  let done = 0
  let none = 0
  let again = 0
  const stopped: typeof todo = []
  for (const t of todo) {
    const works = done + none > 0
    // two in a row and nothing done: it is the machine, and the rest would only stop too
    if (stopped.length > 1 && !works) break
    if (t.stops >= STOPS && !works) {
      skipped.push("the transcriber stopped on it before (name the Note to try again)")
      continue
    }
    const asked = speakersFor(callOf(t.fields, calls), speakers)
    const out = runTranscriber(r.ws.root, r.settings, t.audio, { speakers: asked.speakers, language })
    const now = unchanged(r, t.id, t.fields)
    if (typeof now === "string") {
      skipped.push(now)
      continue
    }
    const sync = { ...(now.sync ?? {}), ...(t.again ? { recounted: true } : {}) }
    delete sync.stops
    if (!("failed" in out)) {
      if (write(r, t.id, doneChanges({ ...now, sync }, out.info, out.section, asked))) {
        done++
        if (t.again) again++
      }
    } else if (out.failed === "no words") {
      none++
      const changes = { ...failedChanges(now, localDay(new Date())), ...(t.again ? { sync } : {}) }
      if (Object.keys(changes).length) write(r, t.id, changes)
    } else {
      if (!only) write(r, t.id, { sync: { ...sync, stops: t.stops + 1 } })
      // as that write left it: it may set the text's spacing straight, which is nobody's edit
      stopped.push({ ...t, fields: readNote(r, t.id) ?? now })
    }
  }
  let stops = stopped.length
  if (stopped.length && done + none > 0) {
    // it read other audio in this run, so it is this audio it cannot read
    for (const t of stopped) {
      const now = unchanged(r, t.id, t.fields)
      if (typeof now === "string") {
        skipped.push(now)
        stops--
      } else {
        const changes = failedChanges(now, localDay(new Date()), "the transcriber stopped on it")
        if (changes) write(r, t.id, changes)
      }
    }
  } else if (stopped.length) {
    r.failed++
    r.say("  the transcriber stopped before it finished, on every recording it was given; none was marked failed")
  }
  r.say(
    `notes transcribe: ${done} transcribed${again ? ` (${again} again, for their call's size)` : ""}` +
      `${none ? ` · no words in ${none}` : ""}${stops ? ` · stopped on ${stops}` : ""}${rest()}`
  )
}

export function tagStep(r: Run, only?: string[]): void {
  let n = 0
  for (const { id, fields } of notesOf(r)) {
    if (only && !only.includes(id)) continue
    const tags = tagsFor(fields)
    if (!tags) continue
    if (r.dryRun || write(r, id, { tags: tags.length ? tags : null })) n++
  }
  r.say(`notes tags: ${r.dryRun ? "would tag" : "tagged"} ${n}`)
}
