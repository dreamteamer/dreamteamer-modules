// Which call a recording is of, by time alone. Pure.
//
// A recording runs from `recorded_at` for `duration`; a call from `starts` to `ends`, an hour when it has no end. The
// call is the one that covers the most of the recording. It is linked only when that is clear: it covers at least 30% of
// the recording, or the two start within 15 minutes, and no other call comes near it. Two close calls are never guessed
// between.
import { knowsTime, type Fields } from "./import.ts"

export interface Call {
  id: string
  starts?: string
  ends?: string
  name?: string
  participants?: string[]
  attendees?: { self?: boolean; response?: string }[]
}
export type Match = { call: string } | { none: "solo" | "two calls" | "no time" }

const HOUR = 3_600_000
const NEAR = 15 * 60_000
const MIN_SHARE = 0.3
const RIVAL = 0.8

/** `h:mm:ss` or `m:ss` in milliseconds; 0 for anything else. */
export function durationMs(d: unknown): number {
  const parts = String(d ?? "")
    .split(":")
    .map(Number)
  if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isFinite(n))) return 0
  return parts.reduce((sum, n) => sum * 60 + n, 0) * 1000
}

/** A title that says the entry only holds a place for a call. */
const placeholder = (c: Call) => /\bplace[\s-]?holders?\b/i.test(String(c.name ?? ""))
const alone = (c: Call) =>
  !(c.attendees ?? []).some(a => !a?.self && a?.response !== "declined") &&
  !(c.participants ?? []).some(p => !p.startsWith("users/"))

/** Whether the matcher looks at a Note: it has audio, no call, nobody tagged it `no-call`, and no call the sync linked
 *  was taken off it. */
export const unmatched = (f: Fields) =>
  !!f.audio && !(f.conversations ?? []).length && !(f.tags ?? []).includes("no-call") && !f.sync?.matched

export function match(note: Fields, calls: Call[]): Match {
  const from = Date.parse(String(note.recorded_at))
  if (!Number.isFinite(from) || !knowsTime(note)) return { none: "no time" }
  const length = Math.max(durationMs(note.duration), 60_000)
  const scored = calls
    .map(call => {
      const start = Date.parse(String(call.starts))
      const end = Date.parse(String(call.ends))
      const until = end > start ? end : start + HOUR
      const share = Math.max(0, Math.min(from + length, until) - Math.max(from, start)) / length
      const near = Math.abs(from - start) <= NEAR
      return { call, score: share >= MIN_SHARE || near ? share + (near ? 0.25 : 0) : -1 }
    })
    .filter(s => s.score >= 0)
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return { none: "solo" }
  let rivals = scored.filter(s => s.score >= scored[0].score * RIVAL)
  for (const weak of [placeholder, alone]) {
    const rest = rivals.filter(s => !weak(s.call))
    if (rest.length) rivals = rest
  }
  return rivals.length === 1 ? { call: rivals[0].call.id } : { none: "two calls" }
}
