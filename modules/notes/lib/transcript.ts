// A Note's transcript: where it stands in the body, whose it is, how many speakers to ask for and when to ask again. Pure.
import { createHash } from "node:crypto"
import type { Fields } from "./import.ts"
import type { Call } from "./match.ts"

/** Asked for when no call says otherwise. Never no number: a diarizer told none splits one voice into many. */
export const DEFAULT_SPEAKERS = 2
/** The most a call's size asks for: an invite list of 24 is not 24 voices. */
export const MAX_SPEAKERS = 8

export const stampOf = (section: string) => createHash("sha256").update(section.trim()).digest("hex").slice(0, 16)

/** The body as what a person typed and the transcript section, which runs from its heading to the end. */
export function split(body: unknown): { typed: string; section: string } {
  const text = String(body ?? "")
  const at = /^## Transcript[ \t]*$/m.exec(text)
  return at ? { typed: text.slice(0, at.index), section: text.slice(at.index) } : { typed: text, section: "" }
}

/** Whether the transcript in the body is still the one a machine wrote. */
export const machineWrote = (f: Fields) => {
  const { section } = split(f.content)
  return !section.trim() || stampOf(section) === f.sync?.body
}

/** How many people a call has: its linked participants, or the attendees who said yes when they are more. */
export function callSize(call: Call | undefined): number {
  if (!call) return 0
  const yes = (call.attendees ?? []).filter(
    (a: Fields) => a.organizer || a.response === "accepted" || a.response === "tentative"
  ).length
  return Math.min(Math.max((call.participants ?? []).length, yes), MAX_SPEAKERS)
}

export interface Asked {
  speakers: number
  from: "default" | "call" | "person"
}
/** The speaker count a transcription is told: a person's, else the call's size when it is two or more, else two. */
export function speakersFor(call: Call | undefined, person?: number): Asked {
  if (person) return { speakers: person, from: "person" }
  const n = callSize(call)
  return n >= 2 ? { speakers: n, from: "call" } : { speakers: DEFAULT_SPEAKERS, from: "default" }
}

/** Whether a transcript is made again: only one asked for with the default, now on a call of another size. The count
 *  ASKED for is compared, never the count found, since somebody on a call may not speak. It is tried once, whatever came
 *  of it (`sync.recounted`). A Note whose voices are named, or whose transcript somebody corrected or left a remark on, is left: the
 *  remark is where a cut made by hand is written down, and the audio still holds what was cut. */
export function recount(f: Fields, call: Call | undefined): boolean {
  const info = f.transcription_info ?? {}
  const want = speakersFor(call)
  return (
    f.transcription === "done" &&
    !f.sync?.recounted &&
    info.speakers_from === "default" &&
    want.from === "call" &&
    want.speakers !== info.speakers_hint &&
    !Object.keys(f.speakers ?? {}).length &&
    !info.notes &&
    machineWrote(f)
  )
}

/** Why a Note is not transcribed, or null when it is. */
export function skip(f: Fields, { redo = false } = {}): string | null {
  if (!f.audio) return "no audio"
  if (!machineWrote(f)) return "its transcript was edited"
  if (!redo && f.transcription !== "pending") return f.transcription === "failed" ? "failed before" : "transcribed"
  return null
}

/** The fields a finished run writes. `section` is the transcriber's `## Transcript` section. Speaker names go: they named
 *  the labels of the transcript before, and a new run hands the labels out again. */
export function doneChanges(f: Fields, info: Fields, section: string, asked: Asked): Fields {
  const typed = split(f.content).typed.trim()
  return {
    content: `${typed ? `${typed}\n\n` : ""}${section.trim()}\n`,
    transcription: "done",
    transcription_info: { ...info, speakers_hint: asked.speakers, speakers_from: asked.from },
    sync: { ...(f.sync ?? {}), body: stampOf(section) },
    ...(Object.keys(f.speakers ?? {}).length ? { speakers: null } : {}),
  }
}

/** What a run that gave no transcript writes: nothing when an earlier one stands. */
export const failedChanges = (f: Fields, day: string, why = "no words"): Fields | null =>
  f.transcription === "done" ? null : { transcription: "failed", transcription_info: { generated: day, notes: why } }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** Say who the voices are: each `Speaker N` that starts a turn is written by name, and the map kept beside it. All the
 *  names change in one pass, so two voices named the wrong way round can be swapped. */
export function nameSpeakers(f: Fields, names: Map<string, { name: string; ref?: string }>): Fields {
  const { typed, section } = split(f.content)
  const speakers: Fields = { ...(f.speakers ?? {}) }
  const shown = (label: string): string => speakers[label]?.name ?? label
  const to = new Map<string, string>()
  for (const [label, who] of names) {
    const now = shown(label)
    if (Object.keys(speakers).some(l => l !== label && shown(l) === now))
      throw new Error(`${label} shares the name ${now} with another voice: transcribe it again to tell them apart`)
    if (!new RegExp(`^(\\[\\d+:\\d{2}\\] )?${escape(now)}:`, "m").test(section))
      throw new Error(`no turn of ${label} in the transcript`)
    to.set(now, who.name)
  }
  const any = [...to.keys()].map(escape).sort((a, b) => b.length - a.length)
  const out = section.replace(
    new RegExp(`^(\\[\\d+:\\d{2}\\] )?(${any.join("|")}):`, "gm"),
    (_m, time, now) => `${time ?? ""}${to.get(now)}:`
  )
  for (const [label, who] of names) speakers[label] = { name: who.name, ...(who.ref ? { ref: who.ref } : {}) }
  // a transcript somebody corrected keeps its own stamp, so it stays theirs
  return {
    content: typed + out,
    speakers,
    ...(machineWrote(f) ? { sync: { ...(f.sync ?? {}), body: stampOf(out) } } : {}),
  }
}
