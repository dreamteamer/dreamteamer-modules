// What happens to each audio file an inbox holds. Pure: the files were read by the caller.
import path from "node:path"
import { instant, localDay, noteId, parseName } from "./names.ts"

export type Fields = Record<string, any>

export const AUDIO = new Set([".m4a", ".mp3", ".wav", ".aac", ".mp4", ".m4b", ".ogg", ".opus", ".flac", ".qta"])

/** An audio file in an inbox, as it was read. `seconds` is null when its length could not be read. */
export interface AudioFile {
  path: string
  /** sha256 of the bytes, hex */
  sha: string
  mtime: Date
  /** its size and exact change time when it was read, to tell later whether it is still the same file */
  mark?: string
  seconds: number | null
  /** changed in the last minute, so it may still be arriving */
  fresh?: boolean
}
export interface NoteRow {
  id: string
  fields: Fields
}

/** Why a file stays in the inbox for a person. */
export type Held = "personal" | "too short" | "unreadable" | "same minute as another Note"
export type Plan =
  | { file: AudioFile; action: "import"; id: string; fields: Fields }
  | { file: AudioFile; action: "known"; note: NoteRow }
  | { file: AudioFile; action: "duplicate" | "arriving" }
  | { file: AudioFile; action: "held"; why: Held }

export const AUTHOR = "scripts/notes-import@0.1.0"
export const fingerprint = (sha: string) => `sha256:${sha}`
/** Where a Note's audio is kept under FILES_FOLDER. */
export const archivePath = (id: string, file: string) =>
  `notes/${id.slice(0, 4)}/${id.slice(5, 7)}/${id}${path.extname(file).toLowerCase()}`

export const formatDuration = (seconds: number) =>
  `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`

/** The minute a recording began, or null: a Note whose file named no time knows only its day. */
export const minuteOf = (f: Fields) => {
  const at = Date.parse(String(f.recorded_at))
  return f.audio && Number.isFinite(at) && knowsTime(f) ? Math.floor(at / 60000) : null
}
/** Whether `recorded_at` is a time and not only a day: the file named one, or somebody has set it since. */
export const knowsTime = (f: Fields) =>
  f.sync?.no_time === undefined || Date.parse(f.sync.no_time) !== Date.parse(String(f.recorded_at))

/** Whether a title holds the marker as a word of its own, wherever it stands: a file held by mistake is one command away
 *  from being filed, and a private one filed by mistake is not one command away from being forgotten. */
export function isPersonal(title: string, marker: string): boolean {
  const word = marker
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return (
    !!word && new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "u").test(title.normalize("NFC").toLowerCase())
  )
}

/** What to do with every file. `named` says a person gave the file, so it is whole; `anyway` files it whatever would
 *  have held it. `archived` says that other bytes are archived under an id, by a Note since removed. */
export function planImport(
  files: AudioFile[],
  notes: NoteRow[],
  {
    marker = "Personal",
    minSeconds = 0,
    now = new Date(),
    named = false,
    anyway = false,
    archived = (_id: string, _file: AudioFile): boolean => false,
  } = {}
): Plan[] {
  const known = new Map(notes.filter(n => n.fields.fingerprint).map(n => [String(n.fields.fingerprint), n]))
  const minutes = new Set(notes.map(n => minuteOf(n.fields)).filter(m => m !== null))
  const taken = new Set(notes.map(n => n.id))
  const seen = new Set<string>()
  return files.map((file): Plan => {
    const print = fingerprint(file.sha)
    const note = known.get(print)
    if (note) return { file, action: "known", note }
    if (seen.has(print)) return { file, action: "duplicate" }
    if (file.fresh && !named) return { file, action: "arriving" }
    seen.add(print)
    const base = path.basename(file.path)
    const { date, time, title, dated } = parseName(base.slice(0, base.length - path.extname(base).length), file.mtime)
    const recorded_at = instant(date, time)
    const minute = time === null ? null : Math.floor(Date.parse(recorded_at) / 60000)
    if (!anyway) {
      if (isPersonal(title, marker)) return { file, action: "held", why: "personal" }
      if (file.seconds === null) return { file, action: "held", why: "unreadable" }
      if (file.seconds < minSeconds) return { file, action: "held", why: "too short" }
      // the store's own copy of a memo still being recorded, copied again when it was whole, has new bytes and this
      if (minute !== null && minutes.has(minute)) return { file, action: "held", why: "same minute as another Note" }
    }
    if (minute !== null) minutes.add(minute)
    const name = title || "Recording"
    const id = noteId(date, name, file.sha, i => taken.has(i) || archived(i, file))
    taken.add(id)
    return {
      file,
      action: "import",
      id,
      fields: {
        name,
        status: "draft",
        origin: "audio",
        original_file: base,
        fingerprint: print,
        recorded_at,
        ...(file.seconds === null ? {} : { duration: formatDuration(file.seconds) }),
        transcription: "pending",
        audio: `\${env:FILES_FOLDER}/${archivePath(id, base)}`,
        author: AUTHOR,
        source: "${env:INBOX_FOLDERS}",
        creation_context: `filed from the inbox on ${localDay(now)}${dated ? "" : "; its file names no day, so its day is the file's own and may be wrong"}`,
        confidence: dated ? "normal" : "low",
        ...(time === null ? { sync: { no_time: recorded_at } } : {}),
      },
    }
  })
}
