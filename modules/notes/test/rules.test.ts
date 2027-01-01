// The rules of filing, matching, transcribing and tagging, each one alone: no file, no workspace.
import { test } from "node:test"
import assert from "node:assert/strict"
import { instant, noteId, parseName, slug } from "../lib/names.ts"
import { planImport, type AudioFile, type Fields } from "../lib/import.ts"
import { match, unmatched, type Call } from "../lib/match.ts"
import {
  callSize,
  doneChanges,
  failedChanges,
  machineWrote,
  nameSpeakers,
  recount,
  skip,
  speakersFor,
  stampOf,
} from "../lib/transcript.ts"
import { tagsFor } from "../lib/tags.ts"

const MTIME = new Date(2031, 2, 9, 18, 0)
const file = (name: string, more: Partial<AudioFile> = {}): AudioFile => ({
  path: `/inbox/notes/${name}`,
  sha: name
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase()
    .padEnd(64, "0")
    .slice(0, 64),
  mtime: MTIME,
  seconds: 600,
  ...more,
})

test("a filename gives a day, a time and a title only when it really holds them", () => {
  const p = (s: string) => {
    const { date, time, title, dated } = parseName(s, MTIME)
    return [date, time, title, dated]
  }
  assert.deepEqual(p("2031 03 05 0900 Northwind weekly"), ["2031-03-05", "09:00", "Northwind weekly", true])
  assert.deepEqual(p("2031-03-05 09.00 Weekly"), ["2031-03-05", "09:00", "Weekly", true])
  assert.deepEqual(p("2031-03-05T09-00-12"), ["2031-03-05", "09:00", "", true])
  assert.deepEqual(p("2031-03-05 budget"), ["2031-03-05", null, "budget", true])
  assert.deepEqual(p("2031-03-05 2590 widgets"), ["2031-03-05", null, "2590 widgets", true], "25:90 is no time")
  assert.deepEqual(p("2031-13-05 x"), ["2031-03-09", null, "2031-13-05 x", false], "month 13 is no day")
  assert.deepEqual(p("New Recording 12"), ["2031-03-09", null, "New Recording 12", false])
  assert.deepEqual(
    p("2031-03-05 2031-03-06 trip"),
    ["2031-03-05", null, "2031-03-06 trip", true],
    "a second date is no time"
  )
  assert.deepEqual(p("2031 03 05 9.05 Weekly"), ["2031-03-05", "09:05", "Weekly", true])
  assert.deepEqual(p("2031-03-05 120 ideas"), ["2031-03-05", null, "120 ideas", true])
  assert.match(instant("2031-03-05", "09:00"), /^2031-03-05T09:00:00[+-]\d{2}:\d{2}$/)
})

test("an id is the day and the title; a taken one gets the start of the file's own hash", () => {
  assert.equal(slug("Café — Q3 / plan"), "cafe-q3-plan")
  assert.equal(slug("🙂"), "recording")
  const taken = new Set(["2031-03-05--weekly"])
  assert.equal(
    noteId("2031-03-05", "Weekly", "abcdef01", i => taken.has(i)),
    "2031-03-05--weekly--abcd"
  )
})

test("two recordings with one title on one day are two Notes, and the same bytes are one", () => {
  const plans = planImport(
    [
      file("2031-03-05 0900 Memo.m4a"),
      file("2031-03-05 1100 Memo.m4a"),
      file("copy.m4a", { sha: file("2031-03-05 0900 Memo.m4a").sha }),
    ],
    []
  )
  assert.deepEqual(
    plans.map(p => p.action),
    ["import", "import", "duplicate"]
  )
  const ids = plans.flatMap(p => (p.action === "import" ? [p.id] : []))
  assert.equal(new Set(ids).size, 2)
  const [first] = plans
  assert.ok(first.action === "import")
  assert.equal(first.fields.audio, "${env:FILES_FOLDER}/notes/2031/03/2031-03-05--memo.m4a")
  assert.equal(
    planImport([file("2031-03-05 0900 Memo.m4a")], [{ id: first.id, fields: first.fields }])[0].action,
    "known"
  )
})

test("what is left for a person, and that naming the file files it", () => {
  const why = (f: AudioFile, opts = {}, notes: any[] = []) => {
    const [p] = planImport([f], notes, opts)
    return p.action === "held" ? p.why : p.action
  }
  assert.equal(why(file("2031-03-05 0900 personal - doctor.m4a")), "personal")
  assert.equal(why(file("2031-03-05 0900 12 - Personal c.m4a")), "personal")
  for (const name of ["9am Personal b", "9.30pm personal", "My personal errands", "5 March 2031 Personal d"])
    assert.equal(why(file(`2031-03-05 ${name}.m4a`)), "personal")
  assert.equal(why(file("2031-03-05 0900 Personalization plan.m4a")), "import", "a longer word is another word")
  assert.equal(why(file("2031-03-05 0900 personal.m4a"), { marker: "" }), "import", "an empty marker holds nothing")
  assert.equal(why(file("2031-03-05 0900 x.m4a", { seconds: null })), "unreadable")
  assert.equal(why(file("2031-03-05 0900 x.m4a", { seconds: 20 })), "import", "short is no reason by itself")
  assert.equal(why(file("2031-03-05 0900 x.m4a", { seconds: 20 }), { minSeconds: 60 }), "too short")
  assert.equal(why(file("2031-03-05 0900 x.m4a", { fresh: true })), "arriving")
  const there = [{ id: "a", fields: { audio: "x", recorded_at: instant("2031-03-05", "09:00") } }]
  assert.equal(why(file("2031-03-05 0900 longer.m4a"), {}, there), "same minute as another Note")
  assert.equal(
    why(file("2031-03-05 0900 personal.m4a", { fresh: true }), { named: true, anyway: true }, there),
    "import"
  )
})

const call = (id: string, starts: string, ends?: string, more: Partial<Call> = {}): Call => ({
  id,
  starts: `2031-03-05T${starts}:00+02:00`,
  ...(ends ? { ends: `2031-03-05T${ends}:00+02:00` } : {}),
  attendees: [{ self: true }, { response: "accepted" }],
  ...more,
})
const memo = (at: string, duration = "50:00") => ({ audio: "x", recorded_at: `2031-03-05T${at}:00+02:00`, duration })

test("a recording is matched to the call it covers, and never guessed between two", () => {
  const weekly = call("weekly", "09:00", "10:00")
  assert.deepEqual(match(memo("09:05"), [weekly, call("later", "11:00", "12:00")]), { call: "weekly" })
  assert.deepEqual(match(memo("08:50", "3:00"), [weekly]), { call: "weekly" }, "started just before it")
  assert.deepEqual(match(memo("13:00"), [weekly]), { none: "solo" })
  assert.deepEqual(match(memo("09:05"), [weekly, call("other", "09:00", "10:00")]), { none: "two calls" })
  assert.deepEqual(match(memo("09:05"), [weekly, call("hold", "09:00", "10:00", { name: "Placeholder" })]), {
    call: "weekly",
  })
  assert.deepEqual(match(memo("09:05"), [weekly, call("me", "09:00", "10:00", { attendees: [{ self: true }] })]), {
    call: "weekly",
  })
  assert.deepEqual(match(memo("09:30", "20:00"), [call("open-ended", "09:00")]), { call: "open-ended" })
})

test("a recording whose file named no time is matched to nothing until somebody sets it", () => {
  const [p] = planImport([file("2031-03-05 thoughts.m4a")], [])
  assert.ok(p.action === "import")
  const midnight = call("midnight", "00:00", "01:00")
  assert.deepEqual(match(p.fields, [midnight]), { none: "no time" })
  assert.deepEqual(match({ ...p.fields, recorded_at: "2031-03-05T09:05:00+02:00" }, [call("w", "09:00", "10:00")]), {
    call: "w",
  })
})

test("a call a person took off is not put back, and `no-call` settles a Note", () => {
  assert.equal(unmatched({ audio: "x" }), true)
  assert.equal(unmatched({ audio: "x", sync: { matched: "conversations/a" } }), false)
  assert.equal(unmatched({ audio: "x", tags: ["no-call"] }), false)
  assert.equal(unmatched({ name: "a thought" }), false)
})

const SECTION = "## Transcript\n\n[00:00] Speaker 0: hello\n\n[00:04] Speaker 1: hi Dana\n\n[00:09] Speaker 0: so\n"
const three = { participants: ["users/sam-diaz", "contacts/dana-oren", "contacts/tom-whitfield"] } as unknown as Call

test("a transcript is made again once, when the default count met a call of another size", () => {
  const first = doneChanges(
    { audio: "x", transcription: "pending" },
    { speaker_count: 2 },
    SECTION,
    speakersFor(undefined)
  )
  const filed: Fields = { audio: "x", ...first }
  assert.equal(first.transcription_info.speakers_hint, 2)
  assert.equal(recount(filed, undefined), false)
  assert.equal(recount(filed, three), true)
  const again = { audio: "x", ...doneChanges(filed, { speaker_count: 2 }, SECTION, speakersFor(three)) }
  assert.equal(recount(again, three), false, "one of the three did not speak")
  assert.equal(
    recount(again, { participants: ["a", "b", "c", "d"] } as unknown as Call),
    false,
    "nor when the call grows"
  )
  const mine = { audio: "x", ...doneChanges(filed, {}, SECTION, speakersFor(three, 1)) }
  assert.equal(recount(mine, three), false, "a person's count stands")
  assert.equal(
    recount({ ...filed, sync: { ...filed.sync, recounted: true } }, three),
    false,
    "tried once, whatever came of it"
  )
  assert.equal(recount({ ...filed, speakers: { "Speaker 0": { name: "Sam" } } }, three), false, "named voices are kept")
  assert.equal(recount({ ...filed, content: filed.content + "edited" }, three), false, "a corrected transcript is kept")
  const remark = { ...filed.transcription_info, notes: "the end was cut by hand" }
  assert.equal(recount({ ...filed, transcription_info: remark }, three), false, "a transcript with a remark is kept")
})

test("a call's size is its people, or who said yes when they are more, and never a whole invite list", () => {
  const yes = (n: number) => Array.from({ length: n }, () => ({ response: "accepted" }))
  assert.equal(callSize({ id: "c", participants: ["users/a"], attendees: yes(3) }), 3)
  assert.equal(callSize({ id: "c", attendees: yes(24) }), 8)
  assert.equal(
    callSize({ id: "c", attendees: [...yes(3), { response: "accepted", optional: true }] as any }),
    4,
    "an optional guest who came"
  )
  assert.deepEqual(speakersFor({ id: "c", attendees: [{ response: "needsAction" }] }), { speakers: 2, from: "default" })
})

test("what a person typed stands above the transcript, and a corrected transcript is never replaced", () => {
  const typed = { audio: "x", transcription: "pending", content: "Ask Dana about the price.\n" }
  assert.equal(skip(typed), null)
  const out = doneChanges(typed, {}, SECTION, speakersFor(undefined))
  assert.ok(out.content.startsWith("Ask Dana about the price.\n\n## Transcript\n"))
  const done = { ...typed, ...out }
  assert.equal(
    machineWrote({ ...done, content: `More.\n\n${done.content}` }),
    true,
    "typing above it is not editing it"
  )
  const edited = { ...done, content: done.content.replace("hello", "Hello,") }
  assert.equal(skip(edited, { redo: true }), "its transcript was edited")
  const redone = doneChanges(done, {}, SECTION.replace("hello", "good morning"), speakersFor(undefined))
  assert.equal(redone.content.match(/## Transcript/g)?.length, 1)
})

test("a redo that gives no words leaves the transcript there was", () => {
  assert.equal(failedChanges({ transcription: "done" }, "2031-03-05"), null)
  assert.equal(failedChanges({ transcription: "pending" }, "2031-03-05")?.transcription, "failed")
  assert.equal(skip({ audio: "x", transcription: "failed" }), "failed before")
})

test("naming a voice writes it into its turns only, can be changed, and keeps the transcript a machine's", () => {
  const note = { audio: "x", content: SECTION, sync: { body: stampOf(SECTION) } }
  const one: Fields = {
    ...note,
    ...nameSpeakers(note, new Map([["Speaker 0", { name: "Sam Diaz", ref: "users/sam-diaz" }]])),
  }
  assert.match(one.content, /^\[00:00\] Sam Diaz: hello$/m)
  assert.match(one.content, /^\[00:04\] Speaker 1: hi Dana$/m)
  assert.equal(machineWrote(one), true)
  const two: Fields = { ...one, ...nameSpeakers(one, new Map([["Speaker 0", { name: "Tom $& Whitfield" }]])) }
  assert.match(two.content, /^\[00:09\] Tom \$& Whitfield: so$/m)
  assert.deepEqual(two.speakers, { "Speaker 0": { name: "Tom $& Whitfield" } })
  const both = {
    ...note,
    ...nameSpeakers(
      note,
      new Map([
        ["Speaker 0", { name: "Dana" }],
        ["Speaker 1", { name: "Sam" }],
      ])
    ),
  }
  const right = nameSpeakers(
    both,
    new Map([
      ["Speaker 0", { name: "Sam" }],
      ["Speaker 1", { name: "Dana" }],
    ])
  )
  assert.match(
    right.content,
    /Sam: hello[^]*Dana: hi Dana[^]*Sam: so/,
    "two voices named the wrong way round are swapped"
  )
  assert.throws(() => nameSpeakers(note, new Map([["Speaker 7", { name: "X" }]])), /no turn of Speaker 7/)
})

test("the sync owns its tags and no other, and says nothing on a thought", () => {
  assert.deepEqual(
    tagsFor({ audio: "x", original_file: "a.m4a", sync: { match: "solo" }, tags: ["pricing", "matched"] }),
    ["pricing", "voice-memo", "solo"]
  )
  assert.deepEqual(tagsFor({ audio: "x.wav", transcription: "done", conversations: ["conversations/c"] }), [
    "recording",
    "matched",
    "transcribed",
  ])
  assert.equal(tagsFor({ audio: "x.wav", tags: ["recording"] }), null)
  assert.equal(tagsFor({ tags: ["idea"] }), null)
})
