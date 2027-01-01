// A calendar event becomes a call once, follows the calendar, and never undoes what a person changed.
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  attendeesOf,
  callId,
  changedCall,
  cleanTitle,
  newCall,
  planCalls,
  skipReason,
  type CalendarEvent,
} from "../lib/calls.ts"

const NOW = Date.parse("2031-03-05T12:00:00Z")
const byEmail = new Map([
  ["dana@northwind.example", "contacts/dana-oren"],
  ["sam@harbor.example", "users/sam-diaz"],
])
const opts = { calendar: "work", byEmail, now: NOW, author: "scripts/conversations-calls@0.1.0" }
const event = (more: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "evt1",
  summary: "Northwind weekly",
  status: "confirmed",
  start: { dateTime: "2031-03-05T09:00:00+02:00" },
  end: { dateTime: "2031-03-05T10:00:00+02:00" },
  attendees: [
    { email: "Sam@harbor.example", self: true, responseStatus: "accepted" },
    { email: "dana@northwind.example", displayName: "Dana Oren", organizer: true, responseStatus: "accepted" },
    { email: "room@resource.example", resource: true },
  ],
  ...more,
})

test("a call holds its times, its people and what the calendar said, and its id holds no word of it", () => {
  const { actions, report } = planCalls([event()], [], opts)
  assert.equal(report.added, 1)
  const a = actions[0]
  assert.ok(a.type === "add")
  assert.match(a.id, /^2031\/03\/2031-03-05--meeting--[0-9a-f]{16}$/)
  assert.equal(a.fields.status, "closed")
  assert.deepEqual(a.fields.participants, ["users/sam-diaz", "contacts/dana-oren"])
  assert.equal(a.fields.attendees.length, 2, "a room is not a person")
  assert.equal(
    planCalls([event()], [{ id: a.id, fields: a.fields }], opts).actions.length,
    0,
    "a second run writes nothing"
  )
})

test("a moved occurrence keeps its id and its record", () => {
  const moved = event({
    originalStartTime: { dateTime: "2031-03-05T09:00:00+02:00" },
    start: { dateTime: "2031-03-06T09:00:00+02:00" },
    end: { dateTime: "2031-03-06T10:00:00+02:00" },
  })
  assert.equal(callId(moved), callId(event()))
  const out = changedCall(newCall(event(), opts), moved, opts)
  assert.equal(out?.starts, "2031-03-06T09:00:00+02:00")
  assert.equal(out?.status, "open", "it starts later now")
})

test("entries that are not calls are left out, each counted by its reason", () => {
  const why = (more: Partial<CalendarEvent>) => skipReason(event(more))
  assert.equal(why({}), null)
  for (const eventType of ["workingLocation", "outOfOffice", "focusTime", "birthday", "fromGmail"])
    assert.equal(why({ eventType }), "not a call")
  assert.equal(why({ start: { date: "2031-03-05" } }), "all-day")
  assert.equal(why({ status: "cancelled" }), "cancelled")
  assert.equal(why({ attendees: [{ email: "sam@harbor.example", self: true }] }), "nobody else on it")
  assert.equal(
    why({
      attendees: [{ email: "s@harbor.example", self: true, responseStatus: "declined" }, { email: "d@x.example" }],
    }),
    "declined"
  )
  assert.equal(why({ id: undefined }), "no event id")
  assert.equal(why({ start: { dateTime: "soon" } }), "no start time")
})

test("a name, a status or a person somebody changed is theirs", () => {
  const stored = newCall(event(), opts)
  const mine = {
    ...stored,
    name: "The one about pricing",
    status: "waiting-on-us",
    participants: ["contacts/dana-oren", "contacts/priya-raman"],
  }
  const renamed = event({ summary: "Northwind weekly (moved)" })
  const out = changedCall(mine, renamed, opts)
  assert.equal(out?.name, undefined)
  assert.equal(out?.status, undefined)
  assert.equal(out?.participants, undefined, "one taken off stays off, one added stays on")
  assert.equal(changedCall(stored, renamed, opts)?.name, "Northwind weekly (moved)", "a name nobody changed follows")
})

test("a cancelled event closes its call and takes nothing off it; hidden guests empty nothing", () => {
  const future = { dateTime: "2031-04-05T09:00:00+02:00" }
  const stored = newCall(event({ start: future, end: { dateTime: "2031-04-05T10:00:00+02:00" } }), opts)
  assert.equal(stored.status, "open")
  const out = changedCall(stored, { id: "evt1", status: "cancelled" }, opts)
  assert.deepEqual(Object.keys(out ?? {}).sort(), ["event", "status"])
  assert.equal(out?.event.calendar, "work")
  assert.equal(changedCall(newCall(event(), opts), event({ attendees: undefined }), opts), null)
})

test("one event read twice is one call; titles are cleaned, never invented", () => {
  assert.equal(planCalls([event(), event()], [], opts).report.skipped["the same event twice"], 1)
  assert.equal(cleanTitle("Fwd: RE:  Weekly   sync"), "Weekly sync")
  assert.equal(newCall(event({ summary: undefined }), opts).name, "(no title)")
  assert.equal(
    attendeesOf(event({ attendees: [{ email: "a@x.example" }, { email: "A@x.example" }, { email: "none" }] })).length,
    1
  )
})

test("only the people the calendar put on a call come off with it, and by address", () => {
  const stored = newCall(event(), opts)
  // Priya was added by hand; the invite then adds her and drops her again
  const withPriya = { ...stored, participants: [...stored.participants, "contacts/priya-raman"] }
  const known = { ...opts, byEmail: new Map([...byEmail, ["priya@northwind.example", "contacts/priya-raman"]]) }
  const invited = event({ attendees: [...event().attendees, { email: "priya@northwind.example" }] })
  const added = { ...withPriya, ...changedCall(withPriya, invited, known) }
  assert.deepEqual({ ...added, ...changedCall(added, event(), known) }.participants, withPriya.participants)
  // Dana's record gets another address: she is still on the invite
  assert.equal(
    changedCall(stored, event(), { ...opts, byEmail: new Map([["sam@harbor.example", "users/sam-diaz"]]) }),
    null
  )
  // Dana leaves the invite
  const without = event({ attendees: event().attendees.filter(a => a.displayName !== "Dana Oren") })
  assert.deepEqual(changedCall(stored, without, opts)?.participants, ["users/sam-diaz"])
  assert.notEqual(
    stored.participants,
    stored.event.wrote.people,
    "two lists, so a hand edit of one is not an edit of both"
  )
})

test("one event read from two calendars belongs to the first", () => {
  const [a] = planCalls([event()], [], opts).actions
  assert.ok(a.type === "add")
  const other = planCalls([event({ htmlLink: "https://other.example/e" })], [{ id: a.id, fields: a.fields }], {
    ...opts,
    calendar: "home",
  })
  assert.equal(other.actions.length, 0)
  assert.equal(other.report.skipped["kept from another calendar"], 1)
})
