// The commands and skills say what the descriptors say. Each key the text tells an agent to read or
// write is checked against the descriptor that declares it, so the two cannot drift apart unseen.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import yaml from "js-yaml"
import { MODULES, closure } from "../../../tests/helpers/workspace.ts"
import { atLeast } from "../../../tests/helpers/atLeast.ts"

const read = rel => fs.readFileSync(path.join(MODULES, rel), "utf8")
const fields = rel => yaml.load(read(rel)).fields
const SUMMARIZE = read("meeting-docs/commands/summarize-meeting.command.md")
const RECORDINGS = fields("recordings/collections/meeting-recordings.collection.yaml")
const SUMMARIES = fields("meeting-docs/collections/meeting-summaries.collection.yaml")

/** Every prose file this module ships. */
const shipped = ["commands", "skills"].flatMap(d => {
  const out = []
  const walk = p => {
    for (const e of fs.readdirSync(p, { withFileTypes: true }))
      e.isDirectory() ? walk(path.join(p, e.name)) : e.name.endsWith(".md") && out.push(path.join(p, e.name))
  }
  walk(path.join(MODULES, "meeting-docs", d))
  return out
})

test("the first step of summarize-meeting stops on a restricted meeting, naming the field", () => {
  const privacy = SUMMARIZE.indexOf("`privacy`")
  assert.ok(privacy > 0, "summarize-meeting never names `privacy`")
  assert.ok(privacy < SUMMARIZE.indexOf("read two sources"), "the privacy check must come before any source is read")
  assert.match(SUMMARIZE, /`privacy: restricted`: no summary is written/)
})

test("the speaker map is `transcription.speakers`; the two caveat fields are both read, and told apart", () => {
  assert.equal(RECORDINGS.notes?.type, "string", "meeting-recordings declares no top-level `notes`")
  assert.equal(RECORDINGS.transcription?.type, "map")
  assert.match(
    RECORDINGS.transcription.description,
    /`notes`/,
    "the recordings descriptor says the block carries the transcriber's notes"
  )
  for (const f of [
    SUMMARIZE,
    read("meeting-docs/commands/analyze-meetings.command.md"),
    read("meeting-docs/skills/analyzing-meetings/SKILL.md"),
  ]) {
    assert.match(f, /`transcription\.speakers`/)
    assert.match(f, /`transcription\.notes`/, "the transcriber's own caveats are read")
    assert.match(f, /top-level/, "and the recording's own `notes` beside them")
  }
})

test("who was in the room is the meeting's `attendees_contacts`; no shipped text puts contact refs in `attendees`", () => {
  const meetings = fields("meetings/collections/meetings.collection.yaml")
  assert.equal(
    meetings.attendees_contacts?.type,
    "contacts",
    "the meetings module this one depends on declares attendees_contacts"
  )
  assert.equal(meetings.attendees?.type, "object")
  const PREPS = fields("meeting-docs/collections/meeting-preps.collection.yaml")
  assert.match(PREPS.attendees.description, /attendees_contacts/)
  assert.match(read("meeting-docs/commands/create-meeting.command.md"), /`attendees_contacts`/)
  assert.match(read("meeting-docs/commands/process-new-meetings.command.md"), /`attendees_contacts`/)
  assert.match(read("meeting-docs/skills/preparing-for-meetings/SKILL.md"), /`attendees_contacts`/)
  const stale = shipped
    .filter(f => /attendees as `contacts\/` refs|meeting's `attendees`[^_]/.test(fs.readFileSync(f, "utf8")))
    .map(f => path.relative(MODULES, f))
  assert.deepEqual(stale, [])
})

test("the id rule: pass --id with the meeting's id, and say why", () => {
  assert.match(SUMMARIZE, /Pass `--id <the meeting's id>`/)
  assert.match(
    SUMMARIZE,
    /filed beside the meeting it summarises, under the month the call was\s+held, not on the day it was written/
  )
  assert.match(read("meeting-docs/collections/meeting-summaries.collection.yaml"), /passes `--id <the meeting's id>`/)
})

test("the summary is written in the language the meeting was held in", () => {
  assert.match(SUMMARIZE, /write the summary in the language the meeting was held in/)
})

test("author is the harness name, which the descriptor pattern accepts", () => {
  const pattern = new RegExp(SUMMARIES.author.pattern)
  assert.match(
    SUMMARIZE,
    /\| `author` \| `agents\/<harness>`, the name of the harness running this command: `agents\/claude-code` under Claude Code/
  )
  assert.ok(pattern.test("agents/claude-code"))
  assert.match(SUMMARIES.author.description, /`agents\/<harness>`/)
})

test("source takes every recording, and the descriptor allows a list", () => {
  assert.equal(SUMMARIES.source.many, true)
  assert.match(SUMMARIZE, /every recording whose transcript you read, one `meeting-recordings\/<id>` element each/)
  assert.doesNotMatch(SUMMARIZE, /\+ <n> screenshots/)
})

test("every post-transcript command and the pipeline stop on a restricted meeting", () => {
  for (const f of [
    "commands/extract-tasks-from-meetings.command.md",
    "commands/analyze-meetings.command.md",
    "commands/process-new-meetings.command.md",
    "skills/analyzing-meetings/SKILL.md",
  ]) {
    assert.match(read(`meeting-docs/${f}`), /`privacy: restricted`/, f)
  }
})

test("a critique is `about` an engagement, never a company", () => {
  const analyses = fields("meeting-docs/collections/meeting-analyses.collection.yaml")
  assert.equal(analyses.about.type, "engagements")
  assert.doesNotMatch(read("meeting-docs/commands/analyze-meetings.command.md"), /`about` to the company/)
})

test("preps and the pipeline name the engagements module this one depends on, not an unnamed standing record", () => {
  const deps = JSON.parse(read("meeting-docs/package.json")).dreamteamer.dependencies
  assert.ok(deps.includes("@dreamteamer/engagements"))
  for (const f of [
    "commands/prepare-for-meeting.command.md",
    "skills/preparing-for-meetings/SKILL.md",
    "commands/process-new-meetings.command.md",
  ]) {
    assert.doesNotMatch(read(`meeting-docs/${f}`), /this module does not ship one/, f)
  }
  assert.match(read("meeting-docs/commands/process-new-meetings.command.md"), /`\/update-engagements`/)
})

// The Voice Memos copy is the first thing the pipeline does where it is installed (it ships with
// @dreamteamer/connectors-macos), named in a lead-in so the ten numbered steps, and every reference to one of
// them by its number, stay where they are.
const PIPELINE = read("meeting-docs/commands/process-new-meetings.command.md")
const flat = text => text.replace(/\s+/g, " ")
const paragraphs = text => text.split(/\n\s*\n/).map(flat)

test("/process-new-meetings runs /fetch-voice-memos first, where it is installed, in a lead-in before step 1", () => {
  const heading = PIPELINE.indexOf("## the sequence")
  const step1 = PIPELINE.indexOf("1. **`/fetch-meetings")
  assert.ok(heading > 0 && step1 > heading)
  const leadIn = flat(PIPELINE.slice(heading + "## the sequence".length, step1))
  assert.match(leadIn, /`\/fetch-voice-memos`/)
  assert.match(leadIn, /it ships with `@dreamteamer\/connectors-macos`/)
  assert.match(leadIn, /[Ff]irst/)
  assert.match(leadIn, /recordings inbox/)
  assert.match(leadIn, /on a `--dry-run`, run `\/fetch-voice-memos --dry-run`/)
  assert.ok(PIPELINE.indexOf("/fetch-voice-memos") > heading, "the copy is named before the sequence it opens")
})

test("without /fetch-voice-memos the pipeline goes on as written; a skipped or refused line or a non-zero exit never stops it", () => {
  const leadIn = flat(PIPELINE.slice(PIPELINE.indexOf("## the sequence"), PIPELINE.indexOf("1. **`/fetch-meetings")))
  assert.match(leadIn, /When `\/fetch-voice-memos` is not installed, go on as written/)
  assert.match(leadIn, /`voice memos: skipped`/)
  assert.match(leadIn, /`voice memos: refused`/)
  assert.match(leadIn, /non-zero exit/)
  assert.match(leadIn, /said in the report/)
  assert.match(leadIn, /never stops the pipeline/)
  assert.match(leadIn, /go on with the inbox as it is/)
  const report = flat(PIPELINE.slice(PIPELINE.indexOf("## report")))
  assert.match(report, /what `\/fetch-voice-memos` printed/)
})

test("the ten numbered steps keep their numbers and their text", () => {
  const block = PIPELINE.slice(
    PIPELINE.indexOf("1. **`/fetch-meetings"),
    PIPELINE.indexOf("**Why analysis comes BEFORE")
  ).trimEnd()
  assert.deepEqual(
    [...block.matchAll(/^(\d+)\. \*\*`(\/[a-z-]+)/gm)].map(m => `${m[1]} ${m[2]}`),
    [
      "1 /fetch-meetings",
      "2 /fetch-new-recordings",
      "3 /match-recording-to-meeting",
      "4 /transcribe-recording",
      "5 /fetch-meeting-screenshots",
      "6 /summarize-meeting",
      "7 /extract-tasks-from-meetings",
      "8 /analyze-meetings",
      "9 /update-engagements",
      "10 /update-contacts-from-meetings",
    ]
  )
  // the block as it stood before the lead-in was written: a changed step is a deliberate change of this line
  assert.equal(
    crypto.createHash("sha256").update(block).digest("hex"),
    "8c725a24d654502b1562167208a5d77e73d38627b28c1644ce9d80bfc7856a3c"
  )
  assert.doesNotMatch(block, /fetch-voice-memos/, "the copy is a lead-in, not a step")
})

test("the --dry-run sentence says a dry run also runs /fetch-voice-memos --dry-run, and what that reads and writes", () => {
  const dry = paragraphs(PIPELINE).find(p => p.includes("`--stop-after <step>`"))
  assert.ok(dry, "no paragraph on --stop-after and --dry-run")
  assert.match(dry, /`--dry-run` runs only step 1's read plus the two `scan`s/)
  assert.match(dry, /a dry run also runs `\/fetch-voice-memos --dry-run`/)
  assert.match(dry, /`@dreamteamer\/connectors-macos`/)
  assert.match(dry, /reads the Voice Memos store through the helper/)
  assert.match(dry, /copies no memo/)
  assert.match(dry, /writes one note outside the workspace/)
})

test("meeting-docs gains no dependency: 0.1.8 without the connector is the pipeline as it was", () => {
  const pkg = JSON.parse(read("meeting-docs/package.json"))
  assert.ok(atLeast(pkg.version, "0.1.8"), pkg.version)
  for (const list of [
    pkg.dreamteamer.dependencies ?? [],
    pkg.dreamteamer.peer_collections ?? [],
    Object.keys(pkg.peerDependencies ?? {}),
    Object.keys(pkg.peerDependenciesMeta ?? {}),
    Object.keys(pkg.dependencies ?? {}),
    Object.keys(pkg.optionalDependencies ?? {}),
  ])
    assert.ok(!list.some(name => /connectors-macos/.test(name)), list.join(", "))
  assert.ok(!closure("meeting-docs").has("connectors-macos"))
  const section = read("meeting-docs/README.md").split(/^## 0\.1\.8\b/m)[1]
  assert.ok(section, "the README has no ## 0.1.8 section")
  assert.match(section.split(/^## /m)[0], /wording only; nothing to do/i)
  assert.match(flat(section.split(/^## /m)[0]), /`\/fetch-voice-memos`/)
})
