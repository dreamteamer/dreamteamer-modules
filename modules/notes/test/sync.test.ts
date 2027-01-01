// `dt notes sync` on the real engine, from the packed tarballs, with a stand-in for uv, ffmpeg and ffprobe: what a
// stranger's workspace does with a memo, twice, and when something is missing, interrupted or somebody's own.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync, spawnSync } from "node:child_process"
import {
  cleanup,
  compileAndCheck,
  editPkg,
  engineEntry,
  installPacked,
  run,
  virginWorkspace,
} from "../../../tests/helpers/workspace.ts"
import activate from "../src/activate.ts"

after(cleanup)

const git = (root: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd: root })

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
[ -f "${root}/during.sh" ] && . "${root}/during.sh"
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
    home,
    tools,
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

test("notes kept in the starter an older init made carry over once their title is a name", () => {
  const root = virginWorkspace()
  fs.writeFileSync(
    path.join(root, "modules", "default", "collections", "notes.collection.yaml"),
    "name: notes\nrecord_title: '{{ title }}'\ndescription: A dated note.\nids:\n  from: '{{ created | date }}--{{ title | slug }}'\n  pattern: ^\\d{4}-\\d{2}-\\d{2}--[a-z0-9-]+$\nfields:\n  title:\n    type: string\n    required: true\n  body:\n    type: markdown\n    body: true\n"
  )
  assert.equal(run(root, ["compile"]).status, 0)
  git(root, "add", "modules")
  git(root, "commit", "-qm", "the starter", "--allow-empty")
  assert.equal(run(root, ["add", "notes", "--title", "An early thought"]).status, 0)
  const renamed = run(root, ["rename-field", "notes", "--name", "title", "--to", "name"])
  assert.equal(renamed.status, 0, renamed.stdout + renamed.stderr)
  // the README's own two lines, before the install
  git(root, "rm", "-q", "modules/default/collections/notes.collection.yaml")
  git(root, "commit", "-qm", "notes come from @dreamteamer/notes")
  installPacked(root, ["notes"])
  compileAndCheck(root)
  assert.match(run(root, ["list", "notes"]).stdout, /An early thought/)
})

test("what a person changes while the audio is transcribed again is kept, with the transcript it was made on", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  const note = `${w.root}/data/notes/${id}.note.md`
  const filed = w.read(id)
  const edits: [string, string, string][] = [
    ["a voice named", "transcription: done", 'transcription: done\nspeakers: {"Speaker 0": {name: Sam Diaz}}'],
    ["a remark", "transcription_info:", "transcription_info:\n  notes: the end was cut by hand"],
    ["a word", "hello from the memo", "hello from the memorial"],
    ["the audio it points at", "audio: ", "audio: other/"],
    ["the state", "transcription: done", "transcription: pending"],
  ]
  for (const [what, from, to] of edits)
    for (const ends of ["", "exit 3"]) {
      const edited = filed.replace(from, to)
      assert.notEqual(edited, filed, what)
      fs.writeFileSync(note, filed)
      fs.writeFileSync(`${w.root}/edited.md`, edited)
      // the stand-in transcriber runs this before it answers, or stops
      fs.writeFileSync(`${w.root}/during.sh`, `cp "${w.root}/edited.md" "${note}"\n${ends}\n`)
      const r = w.notes("transcribe", `notes/${id}`, "--redo")
      assert.equal(w.read(id), edited, `${what}: ${r.out}`)
      assert.match(r.out, /0 transcribed .*it changed while it was transcribed 1/, what)
    }
})

test("a recording the transcriber stopped on, changed or removed while the next one runs, is left to its person", () => {
  const w = workspace()
  const first = (edit: string) => {
    w.drop(`${stamp("08:00")} Crash.m4a`, { text: "crash" })
    w.drop(`${stamp("09:00")} Good.m4a`)
    w.notes("import")
    const crash = `${w.root}/data/notes/${w.ids().find(id => id.includes("crash"))}.note.md`
    // run by the stand-in transcriber, when it is given the second recording
    fs.writeFileSync(`${w.root}/during.sh`, `case "$7" in *good*) ${edit.replaceAll("NOTE", `"${crash}"`)};; esac\n`)
    const r = w.notes("transcribe")
    return { r, left: fs.existsSync(crash) ? fs.readFileSync(crash, "utf8") : null }
  }
  const gone = first("rm NOTE")
  assert.equal(gone.r.status, 0, gone.r.out)
  assert.match(gone.r.out, /1 transcribed .*it was removed while it was transcribed 1/)
  assert.equal(gone.left, null)

  for (const id of w.ids()) fs.rmSync(`${w.root}/data/notes/${id}.note.md`)
  const typed = first("printf 'typed by hand\\n' >> NOTE")
  assert.match(typed.r.out, /1 transcribed .*it changed while it was transcribed 1/)
  assert.match(typed.left, /transcription: pending/)
  assert.match(typed.left, /typed by hand/)
})

test("a recording the transcriber stops on is marked in that run, however its person's text is laid out", () => {
  const w = workspace()
  w.drop(`${stamp("08:00")} Crash.m4a`, { text: "crash" })
  w.drop(`${stamp("09:00")} Good.m4a`)
  w.notes("import")
  const crash = `${w.root}/data/notes/${w.ids().find(id => id.includes("crash"))}.note.md`
  fs.writeFileSync(crash, `${fs.readFileSync(crash, "utf8").trimEnd()}\n\n\ntyped by hand, and no last line break`)
  const r = w.notes("transcribe")
  assert.match(r.out, /1 transcribed · stopped on 1$/m)
  assert.match(fs.readFileSync(crash, "utf8"), /transcription: failed/)
  assert.match(fs.readFileSync(crash, "utf8"), /typed by hand, and no last line break/)
})

test("a transcript that would be made again for its call, edited meanwhile, is not counted as made", () => {
  const w = workspace()
  w.drop(`${stamp("09:02")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  w.call([event("weekly", "09:00", "10:00", 3)])
  w.notes("match")
  const edited = w.read(id).replace("hello from the memo", "hello from the memorial")
  fs.writeFileSync(`${w.root}/edited.md`, edited)
  fs.writeFileSync(`${w.root}/during.sh`, `cp "${w.root}/edited.md" "${w.root}/data/notes/${id}.note.md"\n`)
  const r = w.notes("transcribe")
  assert.match(r.out, /notes transcribe: 0 transcribed · not run: it changed while it was transcribed 1$/m)
  assert.equal(w.read(id), edited)
})

test("setup names the two folders Notes cannot do without, and ffprobe, until they are there", () => {
  const root = virginWorkspace()
  installPacked(root, ["notes"])
  editPkg(root, pkg => delete pkg.dreamteamer.vars)
  fs.writeFileSync(path.join(root, ".env"), "")
  compileAndCheck(root)
  const bin = path.join(root, "only-git-and-node")
  fs.mkdirSync(bin)
  for (const tool of ["git", "node"])
    fs.symlinkSync(
      tool === "node" ? process.execPath : execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
      path.join(bin, tool)
    )
  const unit = (env: Record<string, string>) => {
    const r = run(root, ["status", "--json"], { HOME: root, FILES_FOLDER: "", INBOX_FOLDERS: "", ...env })
    const row = JSON.parse(r.stdout).setup.find((l: { package: string }) => l.package === "@dreamteamer/notes")
    return { state: row.state, says: JSON.stringify(row) }
  }
  const bare = unit({ PATH: bin })
  assert.notEqual(bare.state, "ready", bare.says)
  for (const name of ["Notes archive folder", "Notes inbox folders", "ffprobe"])
    assert.match(bare.says, new RegExp(name), bare.says)
  fs.writeFileSync(path.join(bin, "ffprobe"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  for (const d of ["files", "inbox"]) fs.mkdirSync(path.join(root, d))
  const set = unit({ PATH: bin, FILES_FOLDER: path.join(root, "files"), INBOX_FOLDERS: path.join(root, "inbox") })
  assert.equal(set.state, "ready", set.says)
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

test("recordings the transcriber always stops on hold up nothing that comes later, and end as failed", () => {
  const w = workspace()
  w.drop(`${stamp("08:00")} Crash a.m4a`, { text: "crash" })
  w.drop(`${stamp("08:30")} Crash b.m4a`, { text: "crash" })
  w.drop(`${stamp("10:00")} After.m4a`)
  w.notes("sync")
  assert.match(w.notes("sync").out, /1 transcribed · stopped on 2/)
  const state = w.ids().map(id => /^transcription: (\w+)/m.exec(w.read(id))[1])
  assert.deepEqual(state.sort(), ["done", "failed", "failed"])
})

test("a machine that stops on everything is tried a few times and then writes nothing more", () => {
  const w = workspace()
  w.drop(`${stamp("08:00")} Crash.m4a`, { text: "crash" })
  for (let i = 0; i < 3; i++) assert.equal(w.notes("sync").status, 1)
  const before = w.tree()
  assert.match(w.notes("sync").out, /the transcriber stopped on it before \(name the Note to try again\) 1/)
  assert.equal(w.tree(), before)
  assert.match(w.read(w.ids()[0]), /transcription: pending/)
  // one it can read says the machine works, so the one it could not is the audio's fault
  w.drop(`${stamp("10:00")} Good.m4a`)
  assert.match(w.notes("sync").out, /1 transcribed · stopped on 1/)
})

test("a second pass that fails is not repeated, and the first transcript stays", () => {
  const w = workspace()
  w.drop(`${stamp("09:02")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  w.call([event("weekly", "09:00", "10:00", 4)])
  const audio = spawnSync("find", ["files", "-name", "*.m4a"], { cwd: w.root, encoding: "utf8" }).stdout.trim()
  fs.writeFileSync(path.join(w.root, audio), "crash")
  w.notes("sync")
  w.notes("sync")
  assert.equal(w.runs().length, 2)
  assert.match(w.read(id), /transcription: done[^]*hello from the memo/)
})

test("with no ffprobe nothing is filed, and the line says what to install", () => {
  const w = workspace()
  w.drop(`${stamp("09:02")} Memo.m4a`)
  const node = path.dirname(process.execPath)
  const r = run(w.root, ["notes", "sync"], { ...w.env, PATH: `${node}:/usr/bin:/bin` })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /1 in the inbox and nothing filed: ffprobe is not on PATH/)
  assert.equal(w.inbox().length, 1)
})

test("a call the calendar's owner declined after it was read takes no recording", () => {
  const w = workspace()
  w.call([event("weekly", "09:00", "10:00")])
  const declined = event("weekly", "09:00", "10:00")
  declined.attendees[0].responseStatus = "declined"
  w.call([declined])
  w.drop(`${stamp("09:02")} Memo.m4a`)
  assert.match(w.notes("sync").out, /linked 0 · not linked: solo 1/)
})

test("an archive name a removed Note left behind does not keep a new recording out", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  w.notes("sync")
  assert.equal(run(w.root, ["rm", `notes/${w.ids()[0]}`]).status, 0)
  w.drop(`${stamp("11:00")} Memo.m4a`)
  assert.match(w.notes("sync").out, /filed 1/)
  assert.match(w.ids()[0], /--memo--[0-9a-f]{4}$/)
})

test("a link a person made and took off is not replaced by a guess", () => {
  const w = workspace()
  w.call([event("weekly", "09:00", "10:00"), event("other", "13:00", "14:00")])
  w.drop(`${stamp("15:30")} Memo.m4a`)
  w.notes("sync")
  const [id] = w.ids()
  const other = run(w.root, ["list", "conversations", "--json"]).stdout
  const ref = JSON.parse(other).find((c: any) => /other/.test(c.name ?? c.fields?.name)).id
  assert.equal(run(w.root, ["set", `notes/${id}`, "--conversations", `conversations/${ref}`]).status, 0)
  w.notes("sync")
  run(w.root, ["set", `notes/${id}`, "--conversations", ""])
  run(w.root, ["set", `notes/${id}`, "--recorded_at", "2031-03-05T09:02:00Z"])
  assert.match(w.notes("sync").out, /linked 0/)
})

test("one broken Note is left out and the rest is done; no title is printed", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Secret plan.m4a`)
  w.notes("import")
  fs.writeFileSync(`${w.root}/data/notes/2031-03-01--broken-title.note.md`, "---\nname: [Broken title\n---\n")
  const r = w.notes("sync")
  assert.equal(r.status, 1)
  assert.match(r.out, /1 of the records could not be read/)
  assert.match(r.out, /1 transcribed/)
  assert.doesNotMatch(r.out, /[Bb]roken.title|Secret|secret/)
})

test("every file that stays in the inbox is counted, and a lost archive copy is put back", () => {
  const w = workspace()
  const f = w.drop(`${stamp("09:00")} Memo.m4a`)
  const bytes = fs.readFileSync(f)
  w.notes("import")
  const audio = spawnSync("find", ["files", "-name", "*.m4a"], { cwd: w.root, encoding: "utf8" }).stdout.trim()
  fs.rmSync(path.join(w.root, audio))
  fs.writeFileSync(f, bytes)
  settle(f, 300)
  w.notes("import")
  assert.deepEqual(fs.readFileSync(path.join(w.root, audio)), bytes)
  assert.deepEqual(w.inbox(), [])
  const locked = w.drop(`${stamp("11:00")} Locked.m4a`)
  fs.chmodSync(locked, 0)
  if (process.getuid?.() !== 0) assert.match(w.notes("import").out, /left where it is: could not be read 1/)
  fs.chmodSync(locked, 0o600)
})

test("what a killed run left of a transcript is removed by the next one", () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  w.notes("import")
  fs.writeFileSync(
    `${w.tools}/uv`,
    '#!/bin/sh\nkill -9 $PPID\nmkdir -p "$TRANSCRIPTION_HOME/asr"; echo raw > "$TRANSCRIPTION_HOME/asr/$(basename "$6" .note.md).asr.json"\n',
    { mode: 0o755 }
  )
  w.notes("transcribe")
  spawnSync("sleep", ["0.5"])
  assert.equal(fs.readdirSync(`${w.home}/asr`).length, 1, "the killed run left its raw output")
  fs.writeFileSync(`${w.tools}/uv`, "#!/bin/sh\nexit 3\n", { mode: 0o755 })
  w.notes("transcribe")
  assert.equal(fs.readdirSync(`${w.home}/asr`).length, 0)
})

test("a lock from before this machine started is dead, and a dead lock is taken by one run only", async () => {
  const w = workspace()
  w.drop(`${stamp("09:00")} Memo.m4a`)
  const file = `${w.root}/inbox/.dt-notes.lock`
  fs.writeFileSync(file, JSON.stringify({ pid: 1, host: os.hostname(), at: Date.now() - 400 * 86_400_000 }))
  assert.match(w.notes("import").out, /filed 1/)
  fs.writeFileSync(file, JSON.stringify({ pid: 999999, host: os.hostname(), at: Date.now() }))
  const { spawn } = await import("node:child_process")
  // every process waits for the same instant, then says from when to when it held the lock
  const at = Date.now() + 1500
  const code = `import { lock } from ${JSON.stringify(path.resolve(import.meta.dirname, "../src/files.ts"))}
await new Promise(ok => setTimeout(ok, ${at} - Date.now()))
const r = lock(${JSON.stringify(file)}), from = Date.now()
if (r) { await new Promise(ok => setTimeout(ok, 300)); console.log(from + " " + Date.now()); r() }`
  const held = await Promise.all(
    Array.from(
      { length: 12 },
      () =>
        new Promise<string>(ok => {
          const c = spawn(process.execPath, ["--input-type=module", "-e", code])
          let out = ""
          c.stdout.on("data", d => (out += d))
          c.on("close", () => ok(out.trim()))
        })
    )
  )
  const spans = held.filter(Boolean).map(l => l.split(" ").map(Number))
  assert.ok(spans.length >= 1, "one run works")
  const [first] = spans.sort((x, y) => x[0] - y[0])
  assert.deepEqual(
    spans.filter(s => s !== first && s[0] < first[1]),
    [],
    "and no other while it does"
  )
  assert.deepEqual(
    fs.readdirSync(`${w.root}/inbox`).filter(f => f.startsWith(".dt-notes")),
    []
  )
})

test("a commit that was refused is made by the next run", () => {
  const w = workspace()
  const git = (...a: string[]) => spawnSync("git", a, { cwd: w.root, encoding: "utf8" })
  git("config", "user.name", "Sam Diaz")
  git("config", "user.email", "sam@harbor.example")
  git("add", "-A")
  git("commit", "-qm", "start")
  const hook = `${w.root}/.git/hooks/pre-commit`
  fs.mkdirSync(path.dirname(hook), { recursive: true })
  fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  w.drop(`${stamp("09:00")} Memo.m4a`)
  assert.equal(w.notes("sync", "--commit").status, 1)
  fs.rmSync(hook)
  assert.match(w.notes("sync", "--commit").out, /1 records? committed/)
  assert.match(w.notes("sync", "--commit").out, /nothing written/)
  // what a run without --commit wrote was left to be looked at, and a later --commit leaves it too
  w.drop(`${stamp("11:00")} Clinic.m4a`)
  w.notes("sync")
  w.drop(`${stamp("13:00")} Weekly.m4a`)
  assert.match(w.notes("sync", "--commit").out, /1 records? committed/)
  assert.match(git("status", "--porcelain").stdout, /clinic/)
})

test("an inbox folder that cannot be opened keeps nothing else out, and is said to be a folder", () => {
  const w = workspace()
  const shut = `${w.root}/inbox/notes/shut`
  fs.mkdirSync(shut)
  w.drop(`${stamp("09:00")} Memo.m4a`)
  fs.chmodSync(shut, 0)
  try {
    if (process.getuid?.() === 0) return
    const r = w.notes("import")
    assert.match(r.out, /filed 1 · folders that could not be opened: 1/)
    assert.equal(r.status, 1)
    assert.match(w.notes("status", "--held").out, /folder could not be opened\t.*shut/)
  } finally {
    fs.chmodSync(shut, 0o700)
  }
})

test("the doctor warns when a file or a transcript waited for a day, and when the inbox is not there", async () => {
  const w = workspace({ ready: false })
  const api = await import(engineEntry())
  const old = { PATH: process.env.PATH, home: process.env.TRANSCRIPTION_HOME }
  Object.assign(process.env, w.env)
  try {
    activate(api)
    const { doctorNotes } = await import("../src/doctor.ts")
    const rows = (hours: number) =>
      Object.fromEntries(
        doctorNotes({ root: w.root, pkg: {} } as any, Date.now() + hours * 3_600_000).map(r => [r.label, r])
      )
    w.drop(`${stamp("09:00")} Memo.m4a`)
    assert.equal(rows(0).inbox.state, "ok")
    assert.equal(rows(26).inbox.state, "warn")
    w.notes("sync")
    assert.equal(rows(0).transcripts.state, "ok")
    assert.equal(rows(26).transcripts.state, "warn")
    assert.match(rows(26).transcripts.fix ?? "", /npm install @dreamteamer\/recordings/)
    fs.writeFileSync(`${w.root}/.env`, `INBOX_FOLDERS=${w.root}/gone\nFILES_FOLDER=${w.root}/files\n`)
    assert.equal(rows(0).inbox.state, "warn")
  } finally {
    process.env.PATH = old.PATH
    if (old.home === undefined) delete process.env.TRANSCRIPTION_HOME
    else process.env.TRANSCRIPTION_HOME = old.home
  }
})
