// `dt notes sync` on the real engine, from the packed tarballs, with a stand-in for uv, ffmpeg and ffprobe: what a
// stranger's workspace does with a memo, twice, and when something is missing, interrupted or somebody's own.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, compileAndCheck, installPacked, run, virginWorkspace } from "../../../tests/helpers/workspace.ts"

after(cleanup)

/** A workspace with the two modules, an empty inbox, and a machine that can transcribe: `tools` are its programs. */
function workspace({ conversations = true, ready = true } = {}) {
  const root = virginWorkspace()
  installPacked(root, conversations ? ["conversations", "notes"] : ["notes"])
  const tools = path.join(root, "tools")
  const home = path.join(root, "transcription")
  for (const d of ["files", "inbox/notes", "tools"]) fs.mkdirSync(path.join(root, d), { recursive: true })
  const sh = (name: string, body: string) =>
    fs.writeFileSync(path.join(tools, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  sh("ffmpeg", "exit 0")
  // a file's length is what it says after "seconds="
  sh("ffprobe", `for f; do :; done; s=$(sed -n 's/^seconds=//p' "$f"); [ -n "$s" ] && echo "$s" || exit 1`)
  // uv run --no-sync python transcribe_meeting.py run <record> <audio> --speakers <n>
  sh(
    "uv",
    `[ "$UV_OFFLINE" = 1 ] || exit 9
echo "$*" >> "${root}/uv.log"
record="$6"; audio="$7"; n="$9"
grep -q '^crash' "$audio" && exit 3
if grep -q '^silent' "$audio"; then body=""; else body="[00:00] Speaker 0: hello from the memo

[00:05] Speaker 1: hi"; fi
mkdir -p "$TRANSCRIPTION_HOME/asr"; echo raw > "$TRANSCRIPTION_HOME/asr/$(basename "$record" .note.md).asr.json"
printf -- '---\\nname: recording\\norigin: audio\\ntranscription:\\n  engine: stand-in\\n  speaker_count: 2\\n---\\n\\n## Transcript\\n\\n%s\\n' "$body" > "$record"`
  )
  if (ready) {
    const skill = path.join(root, "node_modules/@dreamteamer/recordings/dist/skills/transcribing-recordings")
    for (const d of [skill, `${home}/venv`, `${home}/models/diarization`, `${home}/models/whisper-ct2`])
      fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(skill, "transcribe_meeting.py"), "")
    for (const f of ["diarization/segmentation.onnx", "diarization/embedding.onnx", "whisper-ct2/model"])
      fs.writeFileSync(path.join(home, "models", f), "x")
  }
  const env = { PATH: `${tools}:${process.env.PATH}`, TRANSCRIPTION_HOME: home }
  compileAndCheck(root)
  const notes = (...args: string[]) => {
    const r = run(root, ["notes", ...args], env)
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  }
  return {
    root,
    env,
    notes,
    /** put a memo in the inbox, there for five minutes already */
    drop(name: string, { seconds = 1800, text = "", folder = "inbox/notes", age = 300 } = {}) {
      const f = path.join(root, folder, name)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, `${text}\nbytes of ${name}\nseconds=${seconds}\n`)
      settle(f, age)
      return f
    },
    call(events: unknown[]) {
      const f = path.join(root, "events.json")
      fs.writeFileSync(f, JSON.stringify(events))
      return run(root, ["conversations", "calls", "--from-events", f])
    },
    ids: () =>
      fs.existsSync(`${root}/data/notes`)
        ? fs.readdirSync(`${root}/data/notes`).map(f => f.replace(".note.md", ""))
        : [],
    read: (id: string) => fs.readFileSync(`${root}/data/notes/${id}.note.md`, "utf8"),
    tree: () =>
      spawnSync("sh", ["-c", "find data files inbox -type f | sort | xargs shasum"], { cwd: root, encoding: "utf8" })
        .stdout,
    runs: () => (fs.existsSync(`${root}/uv.log`) ? fs.readFileSync(`${root}/uv.log`, "utf8").trim().split("\n") : []),
    inbox: () => fs.readdirSync(`${root}/inbox/notes`),
  }
}
/** Date a file's content as written `age` seconds ago. */
function settle(file: string, age: number) {
  const at = new Date(Date.now() - age * 1000)
  fs.utimesSync(file, at, at)
}
const event = (id: string, from: string, to: string, people = 2) => ({
  id,
  summary: `Northwind ${id}`,
  status: "confirmed",
  start: { dateTime: `2031-03-05T${from}:00Z` },
  end: { dateTime: `2031-03-05T${to}:00Z` },
  attendees: Array.from({ length: people }, (_, i) => ({
    email: `p${i}@northwind.example`,
    responseStatus: "accepted",
    ...(i ? {} : { self: true }),
  })),
})
/** The local wall-clock time, as a filename spells it, of a moment given in UTC. */
const stamp = (utc: string) => {
  const d = new Date(`2031-03-05T${utc}:00Z`)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()} ${p(d.getMonth() + 1)} ${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`
}

test("a memo becomes one Note on its call, transcribed, tagged; a second run writes nothing", () => {
  const w = workspace()
  assert.match(w.call([event("weekly", "09:00", "10:00", 3), event("other", "13:00", "14:00")]).stdout, /added 2/)
  w.drop(`${stamp("09:02")} Pricing talk.m4a`)
  const first = w.notes("sync")
  assert.equal(first.status, 0, first.out)
  const [id, ...more] = w.ids()
  assert.equal(more.length, 0)
  assert.match(id, /^2031-03-0\d--pricing-talk$/)
  const note = w.read(id)
  assert.match(note, /conversations\/2031\/03\/2031-03-05--meeting--[0-9a-f]{16}/)
  assert.match(note, /transcription: done/)
  assert.match(note, /speakers_hint: 3/)
  assert.match(note, /speakers_from: call/)
  assert.match(note, /Speaker 0: hello from the memo/)
  for (const tag of ["voice-memo", "matched", "transcribed"]) assert.match(note, new RegExp(`- ${tag}`))
  assert.deepEqual(w.inbox(), [], "the original left the inbox")
  assert.equal(fs.readdirSync(`${w.root}/inbox/trash`).length, 1, "and is kept in its trash")
  assert.deepEqual(fs.readdirSync(`${w.env.TRANSCRIPTION_HOME}/asr`), [], "no raw transcript is left behind")
  assert.doesNotMatch(first.out, /Pricing|pricing|Northwind/, "no title is printed")
  const before = w.tree()
  const second = w.notes("sync")
  assert.match(second.out, /notes sync: nothing written/)
  assert.equal(w.tree(), before)
  assert.equal(w.runs().length, 1)
  // the call lists its Note back, and both collections check clean
  assert.match(run(w.root, ["get", note.match(/conversations\/2031\S+/)[0]]).stdout, new RegExp(`notes/${id}`))
  assert.match(run(w.root, ["check"]).stdout, /0 violations/)
})

test("a call that turns up later links the Note and makes its transcript again once, for its size", () => {
  const w = workspace()
  w.drop(`${stamp("09:02")} Memo.m4a`)
  assert.match(w.notes("sync").out, /not linked: solo 1/)
  const [id] = w.ids()
  assert.match(w.read(id), /speakers_from: default/)
  assert.match(w.read(id), /- solo/)
  w.call([event("weekly", "09:00", "10:00", 4)])
  const again = w.notes("sync").out
  assert.match(again, /linked 1/)
  assert.match(again, /1 transcribed \(1 again/)
  assert.match(w.read(id), /speakers_hint: 4/)
  assert.doesNotMatch(w.read(id), /- solo/)
  assert.match(w.notes("sync").out, /nothing written/, "two voices of four people: not again")
  assert.equal(w.runs().length, 2)
})

test("a machine that cannot transcribe files and links the memo, leaves it pending and says the fix", () => {
  const w = workspace({ ready: false })
  w.drop(`${stamp("09:02")} Memo.m4a`)
  const r = w.notes("sync")
  assert.equal(r.status, 0)
  assert.match(
    r.out,
    /1 waiting, and this machine cannot yet: the transcriber is not installed: npm install @dreamteamer\/recordings/
  )
  assert.match(w.read(w.ids()[0]), /transcription: pending/)
  assert.match(w.notes("sync").out, /nothing written/)
})

test("audio the transcriber cannot read is marked so and holds up nothing after it", () => {
  const w = workspace()
  w.drop(`${stamp("08:00")} Crash.m4a`, { text: "crash" })
  w.drop(`${stamp("09:00")} Silent.m4a`, { text: "silent" })
  w.drop(`${stamp("10:00")} After.m4a`)
  assert.match(w.notes("sync").out, /1 transcribed · no words in 1 · stopped on 1/)
  const state = Object.fromEntries(w.ids().map(id => [id.split("--")[1], /^transcription: (\w+)/m.exec(w.read(id))[1]]))
  assert.deepEqual(state, { after: "done", crash: "failed", silent: "failed" })
  assert.match(w.notes("sync").out, /nothing written/, "neither is tried again by itself")
})

test("a transcriber that stops on everything marks nothing and fails the run", () => {
  const w = workspace()
  for (const at of ["08:00", "09:00", "10:00"]) w.drop(`${stamp(at)} Crash ${at.slice(0, 2)}.m4a`, { text: "crash" })
  const r = w.notes("sync")
  assert.equal(r.status, 1)
  assert.match(r.out, /on every recording it was given; none was marked/)
  assert.equal(w.runs().length, 2, "it gives up after two")
  for (const id of w.ids()) assert.match(w.read(id), /transcription: pending/)
})

test("notes kept in the starter collection carry over once their title is a name", () => {
  const root = virginWorkspace()
  assert.equal(run(root, ["compile"]).status, 0)
  assert.equal(run(root, ["add", "notes", "--title", "An early thought"]).status, 0)
  const renamed = run(root, ["rename-field", "notes", "--name", "title", "--to", "name"])
  assert.equal(renamed.status, 0, renamed.stdout + renamed.stderr)
  installPacked(root, ["notes"])
  compileAndCheck(root)
  assert.match(run(root, ["list", "notes"]).stdout, /An early thought/)
})

test("what is still arriving, personal or unreadable stays in the inbox, and naming the file files it", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Fresh.m4a`, { age: 5 })
  const personal = w.drop(`${stamp("10:00")} Personal thing.m4a`)
  w.drop("broken.m4a", { seconds: "" as unknown as number })
  const r = w.notes("sync")
  assert.match(
    r.out,
    /filed 0 · still arriving 1 \(changed in the last minute: run it again\) · left for you: (personal 1, unreadable 1|unreadable 1, personal 1)/
  )
  assert.equal(w.inbox().length, 3)
  assert.doesNotMatch(r.out, /Personal thing|broken/)
  assert.match(w.notes("status", "--held").out, /personal\t.*Personal thing\.m4a/)
  assert.match(w.notes("import", personal, "--anyway").out, /filed 1/)
  assert.equal(w.inbox().length, 2)
})

test("only the subfolders this workspace names are read", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Theirs.m4a`, { folder: "inbox/meeting-recordings" })
  assert.match(w.notes("sync").out, /0 in the inbox/)
  fs.appendFileSync(`${w.root}/.env`, "NOTES_INBOX_SUBFOLDERS=notes, meeting-recordings\n")
  assert.match(w.notes("sync").out, /filed 1/)
  fs.appendFileSync(`${w.root}/.env`, "NOTES_INBOX_SUBFOLDERS=../elsewhere\n")
  assert.equal(w.notes("sync").status, 2)
})

test("a run that died after the copy, or after the Note, is finished by the next one", () => {
  const w = workspace()
  const name = `${stamp("09:00")} Memo.m4a`
  const f = w.drop(name)
  const bytes = fs.readFileSync(f)
  w.notes("import")
  const [id] = w.ids()
  // died after the Note: the original is still there
  fs.writeFileSync(f, bytes)
  settle(f, 300)
  assert.match(w.notes("import").out, /filed 0/)
  assert.deepEqual(w.inbox(), [])
  // died after the copy: the archive is there and the Note is not
  fs.rmSync(`${w.root}/data/notes/${id}.note.md`)
  fs.writeFileSync(f, bytes)
  settle(f, 300)
  assert.match(w.notes("import").out, /filed 1/)
  assert.deepEqual(w.ids(), [id])
})

test("a person's correction, a removed link and a typed line all survive later runs", () => {
  const w = workspace()
  w.call([event("weekly", "09:00", "10:00")])
  w.drop(`${stamp("09:02")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  const file = `${w.root}/data/notes/${id}.note.md`
  fs.writeFileSync(file, w.read(id).replace("hello from the memo", "hello from Dana"))
  assert.equal(run(w.root, ["set", `notes/${id}`, "--conversations", ""], w.env).status, 0)
  const r = w.notes("sync")
  assert.match(r.out, /linked 0/)
  assert.match(w.read(id), /hello from Dana/)
  assert.match(w.notes("transcribe", `notes/${id}`, "--redo").out, /its transcript was edited 1/)
})

test("two runs never file one inbox at once, and a lock a dead run left is taken over", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  const lock = `${w.root}/inbox/.dt-notes.lock`
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() }))
  assert.match(w.notes("sync").out, /another run is going; nothing done/)
  assert.equal(w.ids().length, 0)
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, host: os.hostname(), at: Date.now() }))
  assert.match(w.notes("sync").out, /filed 1/)
  assert.equal(fs.existsSync(lock), false)
})

test("a dry run writes nothing at all", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  const before = w.tree()
  assert.match(w.notes("sync", "--dry-run").out, /would file 1/)
  assert.equal(w.tree(), before)
})

test("notes works alone: it files and transcribes, and says there are no calls here", () => {
  const w = workspace({ conversations: false })
  w.drop(`${stamp("09:00")} Memo.m4a`)
  const r = w.notes("sync")
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /no calls here/)
  assert.match(w.read(w.ids()[0]), /transcription: done/)
})

test("dt notes name writes a person into the transcript from a name or a record", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  const r = w.notes("name", `notes/${id}`, "0=Sam Diaz")
  assert.equal(r.status, 0, r.out)
  assert.match(w.read(id), /\[00:00\] Sam Diaz: hello/)
  assert.match(w.read(id), /- speakers-named/)
  assert.equal(w.notes("name", `notes/${id}`, "9=Nobody").status, 2)
  assert.equal(w.notes("sync", "--bogus").status, 2)
})

test("--commit commits the Notes it wrote and nothing else that is pending", () => {
  const w = workspace()
  const git = (...a: string[]) => spawnSync("git", a, { cwd: w.root, encoding: "utf8" }).stdout
  git("add", "-A")
  git("-c", "user.name=Sam Diaz", "-c", "user.email=sam@harbor.example", "commit", "-qm", "start")
  git("config", "user.name", "Sam Diaz")
  git("config", "user.email", "sam@harbor.example")
  run(w.root, ["add", "notes", "--name", "Somebody's own thought"])
  w.drop(`${stamp("09:00")} Memo.m4a`)
  const r = w.notes("sync", "--commit")
  assert.match(r.out, /1 records? committed/)
  assert.match(
    git("log", "-1", "--name-only", "--format=%s"),
    /notes: 1 from dt notes sync\n\ndata\/notes\/\S+--memo\.note\.md\n$/
  )
  assert.match(git("status", "--porcelain"), /somebody-s-own-thought/)
})
