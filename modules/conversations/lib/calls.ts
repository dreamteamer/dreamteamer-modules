// A calendar event as a call, in pure functions: no disk, no network, no clock but the one passed in.
//
// ONE WRITER PER FIELD. The calendar owns a call's times, its attendees and its event block. Its name and its status are the
// calendar's only while they are what the sync last wrote, and of the people only those it linked itself, each kept with
// the address it was linked by (`event.wrote`). So a person's change is never undone. Nothing else on the record is touched, and only a field that differs is written.
import { createHash } from "node:crypto"

export type Fields = Record<string, any>

/** The part of a Google Calendar event this module reads. */
export interface CalendarEvent {
  id?: string
  summary?: string
  status?: string
  eventType?: string
  htmlLink?: string
  start?: { dateTime?: string; date?: string }
  end?: { dateTime?: string; date?: string }
  originalStartTime?: { dateTime?: string; date?: string }
  attendees?: {
    email?: string
    displayName?: string
    responseStatus?: string
    organizer?: boolean
    self?: boolean
    optional?: boolean
    resource?: boolean
  }[]
}
export interface Attendee {
  email: string
  name?: string
  response?: string
  organizer?: true
  self?: true
  optional?: true
}
export interface Known {
  id: string
  fields: Fields
}
export type Action = { type: "add"; id: string; fields: Fields } | { type: "set"; id: string; changes: Fields }

/** Google's own event types for a place, an absence, a block of time, a birthday and an import from mail. */
export const NOT_A_CALL = new Set(["workingLocation", "outOfOffice", "focusTime", "birthday", "fromGmail"])

const canonical = (v: unknown): string =>
  JSON.stringify(v ?? null, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map(k => [k, x[k]])
        )
      : x
  )
/** Whether two values hold the same data, whatever order their keys were written in. */
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const sameInstant = (a?: string, b?: string) => (!a && !b) || (!!a && !!b && Date.parse(a) === Date.parse(b))

/** An event's title as a name: no reply or forward prefix, whitespace collapsed. */
export function cleanTitle(summary?: string): string {
  let t = String(summary ?? "")
    .replace(/\s+/g, " ")
    .trim()
  for (let was = ""; was !== t;) {
    was = t
    t = t.replace(/^(fwd?|re)\s*:\s*/i, "")
  }
  return t
}

/** The people on the invite, one row per address; a room is not a person. */
export function attendeesOf(event: CalendarEvent): Attendee[] {
  const seen = new Set<string>()
  const out: Attendee[] = []
  for (const a of event.attendees ?? []) {
    const email = String(a?.email ?? "")
      .trim()
      .toLowerCase()
    if (a?.resource === true || !email.includes("@") || seen.has(email)) continue
    seen.add(email)
    const name = String(a.displayName ?? "").trim()
    out.push({
      email,
      ...(name ? { name } : {}),
      ...(a.responseStatus ? { response: a.responseStatus } : {}),
      ...(a.organizer === true ? { organizer: true as const } : {}),
      ...(a.self === true ? { self: true as const } : {}),
      ...(a.optional === true ? { optional: true as const } : {}),
    })
  }
  return out
}

/** Why an event with no stored call does not become one, or null when it does. */
export function skipReason(event: CalendarEvent): string | null {
  if (!event?.id) return "no event id"
  if (event.status === "cancelled") return "cancelled"
  if (NOT_A_CALL.has(String(event.eventType))) return "not a call"
  if (event.start?.date && !event.start.dateTime) return "all-day"
  if (!Number.isFinite(Date.parse(String(event.start?.dateTime)))) return "no start time"
  const people = attendeesOf(event)
  if (people.some(a => a.self && a.response === "declined")) return "declined"
  if (!people.some(a => !a.self)) return "nobody else on it"
  return null
}

/** A call's id: the day it was first set for (in UTC, so any machine gives the same one) and a hash of the event's
 *  id. It holds no word of a title or a name, and moving the call does not change it. */
export function callId(event: CalendarEvent): string {
  const at = new Date(Date.parse(String(event.originalStartTime?.dateTime ?? event.start?.dateTime)))
  const day = at.toISOString().slice(0, 10)
  const hash = createHash("sha256").update(`calendar-event:${event.id}`).digest("hex").slice(0, 16)
  return `${day.slice(0, 4)}/${day.slice(5, 7)}/${day}--meeting--${hash}`
}

/** What the rule says of a call's status: open until it starts, closed after, closed when it is cancelled. */
export const statusOf = (event: CalendarEvent, starts: string | undefined, now: number) =>
  event.status !== "cancelled" && Date.parse(String(starts)) > now ? "open" : "closed"

/** Somebody on the invite who has a record. */
export interface Linked {
  email: string
  ref: string
}
/** The attendees who have a record, each once. */
export function linked(people: Attendee[], byEmail: Map<string, string>): Linked[] {
  const out = new Map<string, Linked>()
  for (const { email } of people) {
    const ref = byEmail.get(email)
    if (ref && !out.has(ref)) out.set(ref, { email, ref })
  }
  return [...out.values()]
}

const eventBlock = (event: CalendarEvent, calendar: string | undefined, wrote: Fields, had: Fields = {}) => {
  const link = event.htmlLink ?? had.link
  const from = had.calendar ?? calendar
  return {
    eventId: event.id,
    ...(from ? { calendar: from } : {}),
    ...(link ? { link } : {}),
    ...((event.status ?? had.status) ? { status: event.status ?? had.status } : {}),
    wrote,
  }
}

/** A call no record holds yet, as its fields. */
export function newCall(
  event: CalendarEvent,
  { calendar, byEmail, now, author }: { calendar?: string; byEmail: Map<string, string>; now: number; author: string }
): Fields {
  const attendees = attendeesOf(event)
  const people = linked(attendees, byEmail)
  const name = cleanTitle(event.summary) || "(no title)"
  const starts = event.start?.dateTime
  const status = statusOf(event, starts, now)
  return {
    name,
    channel: "meeting",
    starts,
    ...(event.end?.dateTime ? { ends: event.end.dateTime } : {}),
    status,
    ...(people.length ? { participants: people.map(p => p.ref) } : {}),
    attendees,
    event: eventBlock(event, calendar, { name, status, people }),
    author,
    ...(calendar ? { source: `calendar:${calendar}` } : {}),
    confidence: "normal",
  }
}

/** A stored call against what the calendar says now: the fields to write, or null when nothing differs. */
export function changedCall(
  stored: Fields,
  event: CalendarEvent,
  { calendar, byEmail, now }: { calendar?: string; byEmail: Map<string, string>; now: number }
): Fields | null {
  const had: Fields = stored.event ?? {}
  const wrote: Fields = { ...(had.wrote ?? {}) }
  const out: Fields = {}
  // a cancelled event comes thin: it closes the call and takes nothing off it
  if (event.status !== "cancelled") {
    if (event.start?.dateTime && !sameInstant(stored.starts, event.start.dateTime)) out.starts = event.start.dateTime
    if (event.end?.dateTime && !sameInstant(stored.ends, event.end.dateTime)) out.ends = event.end.dateTime
    const people = attendeesOf(event)
    // an invite that hides its guests lists nobody: it never empties a list the call already holds
    if (people.length) {
      if (!same(stored.attendees, people)) out.attendees = people
      const invited = new Set(people.map(p => p.email))
      const ours: Linked[] = (wrote.people ?? []).filter((p: Linked) => invited.has(p.email))
      const have: string[] = stored.participants ?? []
      // somebody this sync linked goes when their address leaves the invite; anybody else is a person's own addition
      const left = (wrote.people ?? []).filter((p: Linked) => !invited.has(p.email)).map((p: Linked) => p.ref)
      const want = have.filter(ref => !left.includes(ref))
      for (const p of linked(people, byEmail)) {
        // one it linked before and that is no longer there was taken off by a person, and stays off
        if (want.includes(p.ref) || ours.some(o => o.ref === p.ref || o.email === p.email)) continue
        want.push(p.ref)
        ours.push(p)
      }
      if (!same(have, want)) out.participants = want
      wrote.people = ours
    }
    const name = cleanTitle(event.summary)
    if (name && name !== wrote.name && stored.name === wrote.name) {
      out.name = name
      wrote.name = name
    }
  }
  const status = statusOf(event, out.starts ?? stored.starts, now)
  if (stored.status === wrote.status && stored.status !== status) {
    out.status = status
    wrote.status = status
  }
  const block = eventBlock(event, calendar, wrote, had)
  if (!same(had, block)) out.event = block
  return Object.keys(out).length ? out : null
}

export interface Report {
  events: number
  added: number
  updated: number
  unchanged: number
  skipped: Record<string, number>
}

/** Every event against every stored call: what to write, and the counts to print. */
export function planCalls(
  events: CalendarEvent[],
  known: Known[],
  opts: { calendar?: string; byEmail: Map<string, string>; now: number; author: string }
): { actions: Action[]; report: Report } {
  const byEvent = new Map(known.filter(k => k.fields.event?.eventId).map(k => [k.fields.event.eventId as string, k]))
  const taken = new Set(known.map(k => k.id))
  const report: Report = { events: events.length, added: 0, updated: 0, unchanged: 0, skipped: {} }
  const skip = (why: string) => (report.skipped[why] = (report.skipped[why] ?? 0) + 1)
  const actions: Action[] = []
  const seen = new Set<string>()
  for (const event of events) {
    if (event?.id && seen.has(event.id)) {
      skip("the same event twice")
      continue
    }
    if (event?.id) seen.add(event.id)
    const have = event?.id ? byEvent.get(event.id) : undefined
    const elsewhere =
      have && opts.calendar && have.fields.event.calendar && have.fields.event.calendar !== opts.calendar
    if (elsewhere) {
      // one event on two calendars differs in its link and in who "self" is: the first it was read from keeps it
      skip("kept from another calendar")
      continue
    }
    if (have) {
      const changes = changedCall(have.fields, event, opts)
      if (changes) actions.push({ type: "set", id: have.id, changes })
      report[changes ? "updated" : "unchanged"]++
      continue
    }
    const why = skipReason(event)
    if (why) {
      skip(why)
      continue
    }
    const id = callId(event)
    if (taken.has(id)) {
      skip("its id is held by another record")
      continue
    }
    taken.add(id)
    actions.push({ type: "add", id, fields: newCall(event, opts) })
    report.added++
  }
  return { actions, report }
}

/** The line a run prints: counts only, never a title, a person or an address. */
export function reportLine(r: Report, { dryRun = false, failed = 0 } = {}): string {
  const skipped = Object.entries(r.skipped)
    .map(([why, n]) => `${why} ${n}`)
    .join(", ")
  const would = dryRun ? "would be " : ""
  return (
    `conversations calls${dryRun ? " (dry run)" : ""}: events ${r.events} · ${would}added ${r.added} · ${would}updated ${r.updated} · ` +
    `unchanged ${r.unchanged}${failed ? ` · failed ${failed}` : ""}${skipped ? ` · skipped: ${skipped}` : ""}`
  )
}
