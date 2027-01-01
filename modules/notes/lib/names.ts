// A recording's filename as a day, a time and a title, and a Note's id. Pure.

/** The invisible direction marks some recorders put around a right-to-left name. */
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const pad = (n: number) => String(n).padStart(2, "0")

/** A title as the readable half of an id: accents off, at most 70 characters. A title with no Latin letter or digit gives
 *  `recording`, and the Note's name keeps it as it was. */
export function slug(title: string): string {
  const s = String(title ?? "")
    .replace(BIDI, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 70)
    .replace(/^-+|-+$/g, "")
  return s || "recording"
}

/** A moment's day where this machine is, as YYYY-MM-DD. */
export const localDay = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`

export interface ParsedName {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM, or null when the name holds no time */
  time: string | null
  title: string
  /** whether the day came from the name, not from the file's own date */
  dated: boolean
}

const DAY = /^(\d{4})[ \-_.](\d{1,2})[ \-_.](\d{1,2})(?!\d)(.*)$/s
/** `0900`, `09.00`, `9:00`, `09-00-12`; four digits together, or an hour and minutes with a mark between them. */
const TIME = /^(\d{2}(?=\d{2})|\d{1,2}(?=[:.\-h]))[:.\-h]?(\d{2})(?:[:.\-]\d{2})?(?=$|[\s_.,]|-(?!\d))/

const realDay = (y: number, m: number, d: number) => {
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

/** `2031 03 05 0900 Weekly` or `2031-03-05 09.00 Weekly` → its day, time and title. A name that starts with no real day
 *  takes the file's own day, which may be the day it was copied, and is marked so. */
export function parseName(stem: string, mtime: Date): ParsedName {
  const clean = String(stem).normalize("NFC").replace(BIDI, "").trim()
  const m = DAY.exec(clean)
  if (m && realDay(+m[1], +m[2], +m[3])) {
    const rest = m[4].replace(/^[\s\-_.,T]+/, "")
    // a second date right after the first belongs to the title: its year is no time of day
    const next = DAY.exec(rest)
    const t = next && +next[1] >= 1900 && realDay(+next[1], +next[2], +next[3]) ? null : TIME.exec(rest)
    const timed = !!t && +t[1] < 24 && +t[2] < 60
    return {
      date: `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`,
      time: timed ? `${pad(+t[1])}:${t[2]}` : null,
      title: (timed ? rest.slice(t[0].length) : rest).replace(/^[\s\-_.,]+/, "").trim(),
      dated: true,
    }
  }
  return {
    date: localDay(mtime),
    time: null,
    title: clean,
    dated: false,
  }
}

/** A local day and time as an instant with this machine's offset on that day; the start of the day with no time. */
export function instant(date: string, time: string | null): string {
  const at = `${date}T${time ?? "00:00"}:00`
  const off = -new Date(at).getTimezoneOffset()
  return `${at}${off < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}

/** A Note's id: its day and title, with the start of its fingerprint when that id is taken, so the same file gets the
 *  same id on any machine. */
export function noteId(date: string, title: string, fingerprint: string, taken: (id: string) => boolean): string {
  const id = `${date}--${slug(title)}`
  if (!taken(id)) return id
  for (let n = 4; n <= fingerprint.length; n += 4) {
    const next = `${id}--${fingerprint.slice(0, n)}`
    if (!taken(next)) return next
  }
  throw new Error("no free id for this recording")
}
