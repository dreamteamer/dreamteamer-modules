// The steps of `dt notes sync`, each of which `dt notes <step>` also runs alone. What is left to do is read from the
// Notes themselves, so a run that died needs no record of its own: the next one finds the same work.
import fs from "node:fs"
import path from "node:path"
import type { Workspace } from "dreamteamer"
import { dt, type Api } from "./engine.ts"
import { audioFile, type Settings } from "./settings.ts"
import { archive, markOf, readAudio, toTrash, walk } from "./files.ts"
import { notReady, transcribe as runTranscriber } from "./transcriber.ts"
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
}

export const notesOf = (r: Run) => [...r.store.readAll("notes")] as NoteRow[]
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
    r.say(
      `  a Note was not written: ${String((e as Error).message)
        .split("\n")[0]
        .replaceAll(id, "<id>")}`
    )
    return false
  }
}

/** Every inbox file and what becomes of it. */
export function inboxPlan(r: Run, { files, anyway = false }: { files?: string[]; anyway?: boolean } = {}): Plan[] {
  const notes = notesOf(r)
  const known = new Set(notes.map(n => n.fields.fingerprint))
  const paths = files ?? [...new Set(r.settings.inboxes.flatMap(i => i.folders.flatMap(f => walk(f))))]
  const read: AudioFile[] = []
  for (const p of paths)
    try {
      read.push(readAudio(p, Date.now(), sha => known.has(`sha256:${sha}`)))
    } catch {
      r.failed++ // moved or not downloaded since it was listed: the next run looks again
    }
  return planImport(read, notes, {
    marker: r.settings.marker,
    minSeconds: r.settings.minSeconds,
    named: !!files,
    anyway,
  })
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

export function importStep(r: Run, plans: Plan[]): void {
  const n = { filed: 0, refused: [] as string[] }
  if (!r.settings.inboxes.length) {
    r.say(
      `notes import: ${r.settings.missingRoots ? "no INBOX_FOLDERS folder is on this machine" : "INBOX_FOLDERS is not set"}`
    )
    if (!plans.length) return
  }
  const todo = plans.filter(p => p.action === "import")
  if (todo.length && !r.settings.filesFolder && !r.dryRun) {
    r.failed++
    r.say(`notes import: ${todo.length} to file, and FILES_FOLDER is not a folder on this machine; nothing was moved`)
    return
  }
  for (const p of r.dryRun ? [] : plans) {
    if (p.action === "known") {
      // a run that died after it filed this one: finish it, once its archived copy is proved
      const kept = audioFile(p.note.fields.audio, r.settings)
      if (kept && archive(p.file.path, kept, p.file.sha) === null) release(r, p.file)
    }
    if (p.action !== "import") continue
    const refused = archive(p.file.path, path.join(r.settings.filesFolder, archivePath(p.id, p.file.path)), p.file.sha)
    if (refused) {
      n.refused.push(refused)
      continue
    }
    try {
      r.store.add("notes", p.fields, { id: p.id })
    } catch (e) {
      r.failed++
      r.say(
        `  a Note was not written: ${String((e as Error).message)
          .split("\n")[0]
          .replaceAll(p.id, "<id>")}`
      )
      continue // the archived copy stays: the next run takes it as its own
    }
    r.wrote.add(p.id)
    n.filed++
    release(r, p.file)
  }
  const held = counted(plans.flatMap(p => (p.action === "held" ? [p.why] : [])))
  const arriving = plans.filter(p => p.action === "arriving").length
  r.failed += n.refused.length
  r.say(
    `notes import: ${plans.length} in the inbox · ${r.dryRun ? `would file ${todo.length}` : `filed ${n.filed}`}` +
      (arriving ? ` · still arriving ${arriving} (changed in the last minute: run it again)` : "") +
      (held ? ` · left for you: ${held}` : "") +
      (n.refused.length ? ` · refused: ${counted(n.refused)}` : "")
  )
}

/** Every call a recording can be of, by id: a cancelled one is not. */
export function callsOf(r: Run): Map<string, Call> {
  const out = new Map<string, Call>()
  if (!has(r, "conversations")) return out
  for (const { id, fields } of r.store.readAll("conversations") as Iterable<NoteRow>)
    if (fields.channel === "meeting" && fields.event?.status !== "cancelled") out.set(id, { ...fields, id } as Call)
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

export function transcribeStep(r: Run, { only, redo = false, speakers, language }: TranscribeOptions = {}): void {
  const calls = callsOf(r)
  const skipped: string[] = []
  const todo: { id: string; fields: Fields; audio: string; again: boolean }[] = []
  for (const { id, fields } of notesOf(r)) {
    if (only && !only.includes(id)) continue
    const again = recount(fields, callOf(fields, calls))
    const why = skip(fields, { redo: (redo && !!only) || again })
    if (why) {
      if (only || (fields.transcription === "pending" && why !== "no audio")) skipped.push(why)
      continue
    }
    const audio = audioFile(fields.audio, r.settings)
    if (audio) todo.push({ id, fields, audio, again })
    else skipped.push("its audio is not on this machine")
  }
  const minutes = Math.round(todo.reduce((sum, t) => sum + durationMs(t.fields.duration), 0) / 60_000)
  const rest = skipped.length ? ` · not run: ${counted(skipped)}` : ""
  if (r.dryRun) return r.say(`notes transcribe: would transcribe ${todo.length} (${minutes} minutes of audio)${rest}`)
  const stop = todo.length ? notReady(r.ws.root, r.settings) : null
  if (stop) return r.say(`notes transcribe: ${todo.length} waiting, and this machine cannot yet: ${stop}`)
  let done = 0
  let none = 0
  const stopped: string[] = []
  todo.sort((a, b) => Date.parse(a.fields.recorded_at) - Date.parse(b.fields.recorded_at))
  for (const t of todo) {
    // two in a row and nothing done: it is the machine, and the rest would only stop too
    if (stopped.length > 1 && !done && !none) break
    const asked = speakersFor(callOf(t.fields, calls), speakers)
    const out = runTranscriber(r.ws.root, r.settings, t.audio, { speakers: asked.speakers, language })
    // written only over the Note this run started from: a person may have opened it meanwhile
    const now = r.store.read("notes", t.id).fields as Fields
    if (String(now.content ?? "") !== String(t.fields.content ?? "")) {
      skipped.push("it changed while it was transcribed")
      continue
    }
    if ("failed" in out) {
      if (out.failed === "no words") {
        none++
        const changes = failedChanges(now, localDay(new Date()))
        if (changes) write(r, t.id, changes)
        continue
      }
      stopped.push(t.id)
      continue
    }
    if (write(r, t.id, doneChanges(now, out.info, out.section, asked))) done++
  }
  if (stopped.length && (done || none)) {
    // it read other audio in this run, so it is this audio it cannot read
    for (const id of stopped) {
      const changes = failedChanges(
        r.store.read("notes", id).fields as Fields,
        localDay(new Date()),
        "the transcriber stopped on it"
      )
      if (changes) write(r, id, changes)
    }
  } else if (stopped.length) {
    r.failed++
    r.say("  the transcriber stopped before it finished, on every recording it was given; none was marked")
  }
  r.say(
    `notes transcribe: ${done} transcribed${todo.some(t => t.again) ? ` (${todo.filter(t => t.again).length} again, for their call's size)` : ""}` +
      `${none ? ` · no words in ${none}` : ""}${stopped.length ? ` · stopped on ${stopped.length}` : ""}${skipped.length ? ` · not run: ${counted(skipped)}` : ""}`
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
