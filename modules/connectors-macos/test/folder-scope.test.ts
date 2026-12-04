// CONNECTORS-MACOS 0.3.0, amendment A (spec 23): the folder is a setting, every folder included. Acceptance lines 9
// (node's half: the step on the five-folder store, and the exact name), 24 (one .env per spelling: the step, the
// tick from auto.json, `auto status` and `setup` name the same folder; the claim's `*` overlap; an edit after `auto
// on`) and 26 (widening the scope copies nothing older than the change). The doctor's half of line 24 is Task 6's,
// the documents' Task 7's.
//
// Every run is on a temporary home with a synthetic store, the step and the tick in this process with the logic
// variant behind the stand-in launcher, `launchctl` a recording stand-in (test/fakeMac.ts). Nothing reaches the real
// home, the real helper or the real store.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { macOnly, cleanupSandboxes, addMemo, landed, workspaceIn, type SyntheticMemo } from "./helpers.ts"
import { mac, sink, launcherOf, firstRead, on, tickOf, spool, type Mac } from "./fakeMac.ts"
import { main as step } from "../bin/voice-memos-step.ts"
import { run as cli } from "../bin/dt-voice-memos.ts"
import { autoStatus, readAuto } from "../lib/voiceMemos/auto.ts"
import { setup } from "../lib/voiceMemos/setup.ts"
import { workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"

after(cleanupSandboxes)

/** The store of spec 23.5 row 9: Meetings, Meetings Northwind, Personal, a memo in no folder, one in Recently Deleted. */
const FIVE: SyntheticMemo[] = [
  { id: "M-ONE", folder: 1, title: "2026 11 17 0930 northwind weekly dana sam" },
  { id: "M-TWO", folder: 1, title: "New Recording 3" },
  { id: "N-ONE", folder: 2, title: "northwind board" },
  { id: "P-ONE", folder: 3, title: "dentist" },
  { id: "U-ONE", folder: null, title: "unfiled thought" },
  { id: "D-ONE", folder: 1, title: "deleted meeting", deleted: true },
]

/** The workspace's .env (the inbox is the sandbox's VOICE_MEMOS_INBOX, which wins over INBOX_FOLDERS). */
const setEnv = (m: Mac, line: string | null) => fs.writeFileSync(path.join(m.ws, ".env"), `${line ?? ""}\n`)

/** Intake started here with nothing in the baseline, so a run copies what it reads (as the engine's tests do). */
function emptyBaseline(m: Mac) {
  fs.mkdirSync(m.files.dir, { recursive: true })
  fs.writeFileSync(m.files.baseline, "")
}

async function stepOf(m: Mac, argv: string[] = [], cwd = m.ws) {
  const out = sink()
  const err = sink()
  const launcher = launcherOf(m)
  const code = await step({
    argv,
    platform: "darwin",
    env: m.env,
    home: m.sb.home,
    cwd,
    out,
    err,
    launcher,
    pinned: m.pinned,
    hardware: () => m.hw,
  })
  return { code, out: out.text(), err: err.text(), calls: launcher.calls }
}

function status(m: Mac) {
  const out = sink()
  const code = autoStatus({ root: m.ws, home: m.sb.home, env: m.env, out })
  return { code, out: out.text() }
}

/** `setup` in this process, with no terminal (it asks nothing then), on the fake Mac's placed helper. */
async function setupOf(m: Mac) {
  const out = sink()
  const err = sink()
  const code = await setup({
    root: m.ws,
    home: m.sb.home,
    env: m.env,
    platform: "darwin",
    tty: { in: false, out: false },
    out,
    err,
    userHome: () => m.sb.home,
    pinned: m.pinned,
  })
  return { code, out: out.text(), err: err.text() }
}

/** The ids filed into the inbox, read from the names filing gives (a memo's title is its file name). */
const filed = (m: Mac, memos: SyntheticMemo[]) =>
  memos
    .filter(x => landed(m.sb).some(n => n.endsWith(`${x.title}.m4a`)))
    .map(x => x.id)
    .sort()

// ── line 9: the step on the five-folder store, each value ───────────────────────────────────────────

describe("line 9: the step reads the folder the setting chooses", { skip: macOnly }, () => {
  const cases: [string | null, string[], number][] = [
    [null, ["M-ONE", "M-TWO"], 0],
    ["VOICE_MEMOS_FOLDER=Personal", ["P-ONE"], 0],
    ['VOICE_MEMOS_FOLDER="*"', ["M-ONE", "M-TWO", "N-ONE", "P-ONE", "U-ONE"], 0],
    ["VOICE_MEMOS_FOLDER=Nowhere", [], 5],
  ]
  for (const [line, ids, code] of cases)
    test(`line 9: ${line ?? "unset"}: copies ${ids.length ? ids.join(", ") : "nothing"} and never the evicted memo, exit ${code}`, async () => {
      const m = mac(FIVE)
      emptyBaseline(m)
      setEnv(m, line === null ? null : `${line}\nINBOX_FOLDERS=${m.sb.inbox}`)
      const r = await stepOf(m)
      assert.equal(r.code, code, r.out + r.err)
      assert.deepEqual(filed(m, FIVE), ids)
      assert.ok(!landed(m.sb).some(n => /deleted meeting/.test(n)), "the memo in Recently Deleted left the store")
      if (code === 5) {
        assert.deepEqual(landed(m.sb), [])
        assert.match(r.err, /no Voice Memos folder has the name/)
      }
    })

  test("line 9: exact name: =meetings copies nothing (exit 5); =Meetings never Meetings Northwind nor 'Meetings '; =Café written decomposed reads the NFC folder", async () => {
    const memos: SyntheticMemo[] = [
      { id: "M-ONE", folder: 1, title: "one meeting" },
      { id: "N-ONE", folder: 2, title: "two northwind" },
      { id: "C-ONE", folder: 3, title: "three cafe" },
      { id: "S-ONE", folder: 4, title: "four spaced" },
    ]
    const folders = { 1: "Meetings", 2: "Meetings Northwind", 3: "Café".normalize("NFC"), 4: "Meetings " }
    const run = async (line: string) => {
      const m = mac(memos, { folders })
      emptyBaseline(m)
      setEnv(m, `${line}\nINBOX_FOLDERS=${m.sb.inbox}`)
      const r = await stepOf(m)
      return { r, ids: filed(m, memos) }
    }
    const lower = await run("VOICE_MEMOS_FOLDER=meetings")
    assert.equal(lower.r.code, 5, lower.r.out + lower.r.err)
    assert.deepEqual(lower.ids, [])
    const exact = await run("VOICE_MEMOS_FOLDER=Meetings")
    assert.equal(exact.r.code, 0, exact.r.out + exact.r.err)
    assert.deepEqual(exact.ids, ["M-ONE"])
    const nfd = await run(`VOICE_MEMOS_FOLDER=${"Café".normalize("NFD")}`)
    assert.equal(nfd.r.code, 0, nfd.r.out + nfd.r.err)
    assert.deepEqual(nfd.ids, ["C-ONE"])
  })
})

// ── line 24: one .env per spelling; the step, the tick and auto status agree ───────────────────────

describe(
  "line 24: one .env per value: the step, the tick (from auto.json) and auto status name the same folder",
  { skip: macOnly },
  () => {
    const spellings: [string | null, string][] = [
      [null, "Meetings"],
      ["VOICE_MEMOS_FOLDER=", "Meetings"],
      ["VOICE_MEMOS_FOLDER=   ", "Meetings"],
      ["VOICE_MEMOS_FOLDER=Meetings", "Meetings"],
      ["VOICE_MEMOS_FOLDER=Personal", "Personal"],
      ['VOICE_MEMOS_FOLDER="*"', "every folder"],
      ["VOICE_MEMOS_FOLDER='*'", "every folder"],
      ["VOICE_MEMOS_FOLDER=* ", "every folder"],
      ['VOICE_MEMOS_FOLDER=" Meetings "', "Meetings"],
    ]
    for (const [line, said] of spellings)
      test(`line 24: ${JSON.stringify(line ?? "unset")} reads ${said}`, async () => {
        const m = mac(FIVE)
        setEnv(m, `${line ?? ""}\nINBOX_FOLDERS=${m.sb.inbox}`)
        // the step's state line
        const s = await stepOf(m, ["--dry-run"])
        assert.equal(s.code, 0, s.out + s.err)
        assert.match(s.out, new RegExp(` · folder: ${said} · automatic intake: off here$`, "m"))
        const args = said === "every folder" ? ["--all-folders"] : ["--folder", said]
        assert.deepEqual(s.calls[0]?.args, args, "the step's list")
        // auto on records it; the tick reads auto.json
        const o = await on(m)
        assert.equal(o.code, 0, o.out + o.err)
        assert.equal(readAuto(m.key, m.sb.home)?.folder, said === "every folder" ? "*" : said)
        const t = await tickOf(m, { storeMtime: () => Math.random() })
        assert.deepEqual(t.launcher.calls[0]?.args, args, "the tick's list")
        // auto status
        const st = status(m)
        assert.equal(st.code, 0)
        assert.match(st.out, new RegExp(`^folder: ${said}$`, "m"))
        assert.doesNotMatch(st.out, /automatic intake reads/, "a mismatch where there is none")
        // setup: `(default)` only when the setting is unset, empty or spaces
        const unset = line === null || /^VOICE_MEMOS_FOLDER=\s*$/.test(line)
        const su = await setupOf(m)
        assert.equal(su.code, 0, su.out + su.err)
        assert.match(su.out, new RegExp(`^folder: ${said}${unset ? " \\(default\\)" : ""}$`, "m"))
        assert.doesNotMatch(su.out, /automatic intake reads/, "setup: a mismatch where there is none")
      })

    test("line 24: a folder named * in the store is said as a count, never read alone by *", async () => {
      const m = mac([{ id: "T-ONE", folder: 1, title: "t" }], { folders: { 1: "*" } })
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`)
      const s = await stepOf(m, ["--dry-run"])
      assert.equal(s.code, 0, s.out + s.err)
      assert.deepEqual(s.calls[0]?.args, ["--all-folders"])
      assert.match(status(m).out, /^a folder named \* exists; \* means every folder$/m)
      const su = await setupOf(m)
      assert.equal(su.code, 0, su.out + su.err)
      assert.match(su.out, /^folder: every folder$/m)
      assert.match(su.out, /^a folder named \* exists; \* means every folder$/m)
    })

    test("line 24: a folder named * is still said when the setting names a folder the store does not have", async () => {
      const m = mac([{ id: "T-ONE", folder: 1, title: "t" }], { folders: { 1: "*" } })
      setEnv(m, `VOICE_MEMOS_FOLDER=Nowhere\nINBOX_FOLDERS=${m.sb.inbox}`)
      const s = await stepOf(m, ["--dry-run"])
      assert.equal(s.code, 5, s.out + s.err)
      assert.match(s.err, /no Voice Memos folder has the name/)
      assert.match(s.err, /a folder named \* exists; \* means every folder/, s.err)
      const note = JSON.parse(fs.readFileSync(m.files.lastRun, "utf8"))
      assert.equal(note.outcome, "no-folder")
      assert.equal(note.star_folder, true, "the no-folder note does not carry star_folder")
      assert.match(status(m).out, /^a folder named \* exists; \* means every folder$/m)
      const su = await setupOf(m)
      assert.equal(su.code, 0, su.out + su.err)
      assert.match(su.out, /^a folder named \* exists; \* means every folder$/m)
    })
  }
)

describe("line 24: claim: * overlaps every folder on one Mac", { skip: macOnly }, () => {
  for (const [first, second] of [
    ['VOICE_MEMOS_FOLDER="*"', "VOICE_MEMOS_FOLDER=Meetings"],
    ["VOICE_MEMOS_FOLDER=Meetings", 'VOICE_MEMOS_FOLDER="*"'],
  ])
    test(`line 24: claim: a workspace holding ${first.split("=")[1]} refuses a second's ${second.split("=")[1]}, exit 6, naming it`, async () => {
      const m = mac(FIVE)
      emptyBaseline(m)
      setEnv(m, `${first}\nINBOX_FOLDERS=${m.sb.inbox}`)
      const a = await stepOf(m)
      assert.equal(a.code, 0, a.out + a.err)
      const other = workspaceIn(m.sb, "client-ws")
      fs.writeFileSync(path.join(other, ".env"), `${second}\nINBOX_FOLDERS=${m.sb.inbox}\n`)
      const before = landed(m.sb).length
      const b = await stepOf(m, [], other)
      assert.equal(b.code, 6, b.out + b.err)
      assert.match(b.err, /held by the workspace ws\b/)
      assert.equal(b.calls.length, 0, "the second workspace started a helper")
      assert.equal(landed(m.sb).length, before)
      const files = workspaceFiles(workspaceKey(other), m.sb.home)
      assert.ok(!fs.existsSync(files.spool) || fs.readdirSync(files.spool).length === 0)
    })
})

// ── line 24 (claim), test-stage fix pass: claims released and swapped between two workspaces ──────────

/** A step in `root` with its own inbox (no VOICE_MEMOS_INBOX: each workspace's .env names its INBOX_FOLDERS). */
async function stepIn(m: Mac, root: string, argv: string[] = []) {
  const out = sink()
  const err = sink()
  const launcher = launcherOf(m)
  const { VOICE_MEMOS_INBOX: _, ...env } = m.env
  const code = await step({
    argv,
    platform: "darwin",
    env,
    home: m.sb.home,
    cwd: root,
    out,
    err,
    launcher,
    pinned: m.pinned,
    hardware: () => m.hw,
  })
  return { code, out: out.text(), err: err.text(), calls: launcher.calls }
}

/** `npx dt-voice-memos folder release` in `root`, a person with a terminal. */
async function release(m: Mac, root: string) {
  const out = sink()
  const code = await cli(["folder", "release"], {
    env: m.env,
    platform: "darwin",
    home: m.sb.home,
    cwd: root,
    out,
    err: out,
    tty: { in: true, out: true },
  })
  assert.equal(code, 0, out.text())
}

/** A second workspace on the fake Mac with its own inbox and folder setting. */
function workspaceWith(m: Mac, name: string, folder: string) {
  const root = workspaceIn(m.sb, name)
  const inbox = path.join(m.sb.dir, `inbox-${name}`)
  fs.mkdirSync(inbox, { recursive: true })
  const write = (f: string) =>
    fs.writeFileSync(path.join(root, ".env"), `VOICE_MEMOS_FOLDER=${f}\nINBOX_FOLDERS=${inbox}\n`)
  write(folder)
  const inboxIds = (memos: SyntheticMemo[]) => {
    const dir = path.join(inbox, "meeting-recordings")
    const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []
    return memos.filter(x => names.some(n => n.endsWith(`${x.title}.m4a`))).map(x => x.id)
  }
  return { root, setFolder: write, inboxIds }
}

describe("line 24: claim: claims released and swapped between two workspaces", { skip: macOnly }, () => {
  test("line 24: claim: a memo one workspace filed is not copied again by the other after the claims are released and swapped (every folder against one)", async () => {
    const m = mac(FIVE)
    const x1: SyntheticMemo = { id: "X-ONE", folder: 1, title: "swap one" }
    const x2: SyntheticMemo = { id: "X-TWO", folder: 1, title: "swap two" }
    const w1 = workspaceWith(m, "w-one", '"*"')
    const w2 = workspaceWith(m, "w-two", "Meetings")
    // w1 reads every folder: its first run takes the baseline, then it files a memo added after it
    assert.equal((await stepIn(m, w1.root)).code, 0)
    addMemo(m.sb.home, x1)
    assert.equal((await stepIn(m, w1.root)).code, 0)
    assert.deepEqual(w1.inboxIds([x1, x2]), ["X-ONE"])
    // w2 on Meetings is refused while w1 holds *
    const refused = await stepIn(m, w2.root)
    assert.equal(refused.code, 6, refused.out + refused.err)
    assert.equal(refused.calls.length, 0)
    // w1 frees it; w2 takes its baseline, then files a memo added after it
    await release(m, w1.root)
    assert.equal((await stepIn(m, w2.root)).code, 0)
    addMemo(m.sb.home, x2)
    const filed2 = await stepIn(m, w2.root)
    assert.equal(filed2.code, 0, filed2.out + filed2.err)
    assert.deepEqual(w2.inboxIds([x1, x2]), ["X-TWO"])
    // w1 on * is refused while w2 holds Meetings; w2 frees it; w1, now on Meetings, runs
    assert.equal((await stepIn(m, w1.root)).code, 6)
    await release(m, w2.root)
    w1.setFolder("Meetings")
    const back = await stepIn(m, w1.root)
    assert.equal(back.code, 0, back.out + back.err)
    assert.deepEqual(
      w1.inboxIds([x1, x2]),
      ["X-ONE"],
      "the memo w2 filed was filed again by w1: one memo in two inboxes"
    )
    // and w2, back on every folder after w1 freed nothing: refused, naming w1
    w2.setFolder('"*"')
    const last = await stepIn(m, w2.root)
    assert.equal(last.code, 6, last.out + last.err)
    assert.match(last.err, /held by the workspace w-one\b/)
    assert.deepEqual(w2.inboxIds([x1, x2]), ["X-TWO"])
  })
})

describe("line 24: claim: a workspace's claim follows its setting", { skip: macOnly }, () => {
  test("line 24: claim: a workspace that changes VOICE_MEMOS_FOLDER frees the folder it read before at its next run; the workspace that reads that folder next is not refused", async () => {
    const m = mac(FIVE)
    const w1 = workspaceWith(m, "w-one", "Meetings")
    const w2 = workspaceWith(m, "w-two", "Meetings")
    assert.equal((await stepIn(m, w2.root)).code, 0) // w2 reads Meetings and claims it
    w2.setFolder("Personal")
    const moved = await stepIn(m, w2.root)
    assert.equal(moved.code, 0, moved.out + moved.err)
    const a = await stepIn(m, w1.root)
    assert.equal(a.code, 0, a.out + a.err)
    const b = await stepIn(m, w1.root)
    assert.equal(b.code, 0, b.out + b.err)
    // and w1's auto on, which reads the last run's note, is not refused for a folder w2 no longer reads
    const o = await on(m, { root: w1.root, env: (({ VOICE_MEMOS_INBOX: _, ...e }) => e)(m.env) })
    assert.equal(o.code, 0, o.out + o.err)
  })

  test("line 24: claim: a workspace whose agent still reads the old folder (auto on not run again) keeps that claim", async () => {
    const m = mac(FIVE)
    const w1 = workspaceWith(m, "w-one", "Meetings")
    const w2 = workspaceWith(m, "w-two", "Meetings")
    const env = (({ VOICE_MEMOS_INBOX: _, ...e }) => e)(m.env)
    assert.equal((await stepIn(m, w2.root, ["--dry-run"])).code, 0)
    assert.equal((await on(m, { root: w2.root, env })).code, 0) // w2's agent reads Meetings
    w2.setFolder("Personal")
    assert.equal((await stepIn(m, w2.root)).code, 0) // the step reads Personal; the agent still reads Meetings
    const a = await stepIn(m, w1.root)
    assert.equal(a.code, 6, a.out + a.err)
    assert.match(a.err, /held by the workspace w-two\b/)
    assert.equal(a.calls.length, 0)
  })
})

// ── line 24 (edit after on) and line 26 ────────────────────────────────────────────────────────────

const MISMATCH = "automatic intake reads Meetings; .env says every folder: npx dt-voice-memos auto on, to change it"

describe(
  "line 26: a wider setting copies nothing older than the change; the agent keeps its folder until auto on",
  { skip: macOnly },
  () => {
    test("line 26: edit after on: the tick still lists Meetings; the step and auto status print the mismatch line and its fix; auto on again widens the tick", async () => {
      const m = mac(FIVE)
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`)
      const t = await tickOf(m, { storeMtime: () => Math.random() })
      assert.deepEqual(t.launcher.calls[0]?.args, ["--folder", "Meetings"], "the tick took .env's edit on its own")
      const s = await stepOf(m, ["--dry-run"])
      assert.equal(s.code, 0, s.out + s.err)
      assert.ok(s.out.split("\n").includes(`voice memos: ${MISMATCH}`), s.out)
      assert.ok(status(m).out.split("\n").includes(MISMATCH), status(m).out)
      const su = await setupOf(m)
      assert.ok(su.out.split("\n").includes(MISMATCH), su.out)
      const again = await on(m)
      assert.equal(again.code, 0, again.out + again.err)
      const t2 = await tickOf(m, { storeMtime: () => Math.random() })
      assert.deepEqual(t2.launcher.calls[0]?.args, ["--all-folders"])
      assert.doesNotMatch(status(m).out, /automatic intake reads/)
      const s2 = await stepOf(m, ["--dry-run"])
      assert.doesNotMatch(s2.out, /automatic intake reads/)
    })

    test("line 26: baseline under Meetings, then *: the step copies no memo older than the change and says how many it left; one added after is copied; --since copies the older", async () => {
      const m = mac(FIVE)
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      const first = await stepOf(m) // intake starts here: the baseline, under Meetings
      assert.equal(first.code, 0, first.out + first.err)
      assert.deepEqual(landed(m.sb), [])
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`)
      const widened = await stepOf(m)
      assert.equal(widened.code, 0, widened.out + widened.err)
      assert.deepEqual(landed(m.sb), [], "a memo older than the change was copied")
      assert.match(widened.out, /^voice memos: folder changed: 3 earlier memos left for --since/m)
      // after the change: one in Personal, one in no folder
      const after: SyntheticMemo[] = [
        { id: "P-NEW", folder: 3, title: "new personal folder memo" },
        { id: "U-NEW", folder: null, title: "new unfiled memo" },
      ]
      for (const x of after) addMemo(m.sb.home, x)
      const next = await stepOf(m)
      assert.equal(next.code, 0, next.out + next.err)
      assert.deepEqual(filed(m, after), ["P-NEW", "U-NEW"])
      assert.doesNotMatch(next.out, /folder changed/, "the scope widened twice")
      assert.deepEqual(filed(m, FIVE), [])
      // a person's --since copies the older ones
      const day = new Date(Date.now() - 3 * 86400_000)
      const since = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
      const older = await stepOf(m, ["--since", since])
      assert.equal(older.code, 0, older.out + older.err)
      assert.deepEqual(filed(m, FIVE), ["M-ONE", "M-TWO", "N-ONE", "P-ONE", "U-ONE"])
    })

    test("line 26: the tick: switched on under Meetings, then *: no memo older than the change, before or after auto on again; one added after is copied", async () => {
      const m = mac(FIVE)
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`)
      const t = await tickOf(m, { storeMtime: () => Math.random() })
      assert.equal(t.outcome, "ok")
      assert.deepEqual(spool(m), [])
      assert.equal((await on(m)).code, 0) // a person widens the agent
      const t2 = await tickOf(m, { storeMtime: () => Math.random() })
      assert.equal(t2.outcome, "ok")
      assert.deepEqual(spool(m), [], "the agent copied a memo older than the change")
      addMemo(m.sb.home, { id: "N-NEW", folder: 2, title: "new northwind memo" })
      const t3 = await tickOf(m, { storeMtime: () => Math.random() })
      assert.equal(t3.outcome, "ok")
      assert.deepEqual(spool(m), ["N-NEW.json", "N-NEW.m4a"])
    })

    test("line 26: a narrower setting adds nothing, and the step and the agent at different scopes never take a new memo into the baseline", async () => {
      const m = mac(FIVE)
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`)
      assert.equal((await stepOf(m)).code, 0) // baseline under *
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`) // narrowed to Meetings
      const narrowed = await stepOf(m)
      assert.doesNotMatch(narrowed.out, /folder changed/)
      addMemo(m.sb.home, { id: "P-NEW", folder: 3, title: "new personal folder memo" })
      setEnv(m, `VOICE_MEMOS_FOLDER="*"\nINBOX_FOLDERS=${m.sb.inbox}`) // and back
      const back = await stepOf(m)
      assert.equal(back.code, 0, back.out + back.err)
      assert.doesNotMatch(back.out, /folder changed/, "* was covered already")
      assert.deepEqual(filed(m, [{ id: "P-NEW", folder: 3, title: "new personal folder memo" }]), ["P-NEW"])
    })
  }
)

// ── line 8: the personal marker from the workspace's .env (code review round 1) ────────────────────

describe(
  "line 8: VOICE_MEMOS_PERSONAL_MARKER is read like VOICE_MEMOS_FOLDER: the process first, then .env",
  { skip: macOnly },
  () => {
    const WORK = { id: "M-WORK", folder: 1, title: "work call" }
    const PRIVATE = { id: "M-PRIV", folder: 1, title: "Private call with family" }

    test("line 8: a marker of Private in .env keeps a Private memo out of the step's copy and filing", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `VOICE_MEMOS_PERSONAL_MARKER=Private\nINBOX_FOLDERS=${m.sb.inbox}`)
      assert.equal((await stepOf(m)).code, 0) // the baseline
      addMemo(m.sb.home, WORK)
      addMemo(m.sb.home, PRIVATE)
      const s = await stepOf(m)
      assert.equal(s.code, 0, s.out + s.err)
      assert.deepEqual(filed(m, [WORK, PRIVATE]), ["M-WORK"])
      const copied = fs.readFileSync(m.files.copied, "utf8")
      assert.ok(!copied.includes("M-PRIV"), "the Private memo was copied")
      assert.equal(JSON.parse(fs.readFileSync(m.files.lastRun, "utf8")).counts.personal, 1)
    })

    test("line 8: auto on records .env's marker in auto.json, and the tick keeps a Private memo out of the spool", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `export VOICE_MEMOS_PERSONAL_MARKER = "Private"\nINBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      const r = await on(m)
      assert.equal(r.code, 0, r.out + r.err)
      assert.equal(readAuto(m.key, m.sb.home)?.marker, "Private")
      addMemo(m.sb.home, WORK)
      addMemo(m.sb.home, PRIVATE)
      const t = await tickOf(m, { storeMtime: () => Math.random() })
      assert.equal(t.outcome, "ok")
      assert.deepEqual(spool(m), ["M-WORK.json", "M-WORK.m4a"])
      assert.equal(t.note?.counts.personal, 1)
    })

    test("line 8: the process's own variable wins over .env", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `VOICE_MEMOS_PERSONAL_MARKER=Private\nINBOX_FOLDERS=${m.sb.inbox}`)
      m.env.VOICE_MEMOS_PERSONAL_MARKER = "Work"
      assert.equal((await stepOf(m)).code, 0)
      addMemo(m.sb.home, WORK)
      addMemo(m.sb.home, PRIVATE)
      assert.equal((await stepOf(m)).code, 0)
      assert.deepEqual(filed(m, [WORK, PRIVATE]), ["M-PRIV"])
    })

    test("line 8: an empty marker in .env is still refused, by the step and by auto on, before any helper starts", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      for (const line of ["VOICE_MEMOS_PERSONAL_MARKER=", 'VOICE_MEMOS_PERSONAL_MARKER="  "']) {
        setEnv(m, `${line}\nINBOX_FOLDERS=${m.sb.inbox}`)
        const s = await stepOf(m)
        assert.equal(s.code, 2, s.out + s.err)
        assert.match(s.err, /personal marker \(VOICE_MEMOS_PERSONAL_MARKER\) cannot be empty/)
        assert.deepEqual(s.calls, [], "a helper started under an empty marker")
        const r = await on(m)
        assert.equal(r.code, 2, r.out + r.err)
        assert.match(r.err, /personal marker \(VOICE_MEMOS_PERSONAL_MARKER\) cannot be empty/)
        assert.equal(readAuto(m.key, m.sb.home), null, "auto on wrote auto.json under an empty marker")
      }
    })

    test("line 8: a marker edited in .env after auto on: the step, auto status and setup print the mismatch line", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      setEnv(m, `VOICE_MEMOS_PERSONAL_MARKER=Private\nINBOX_FOLDERS=${m.sb.inbox}`)
      const line =
        'automatic intake leaves out titles starting with "Personal"; .env says "Private": npx dt-voice-memos auto on, to change it'
      const s = await stepOf(m, ["--dry-run"])
      assert.equal(s.code, 0, s.out + s.err)
      assert.ok(s.out.split("\n").includes(`voice memos: ${line}`), s.out)
      assert.ok(status(m).out.split("\n").includes(line), status(m).out)
      assert.ok((await setupOf(m)).out.split("\n").includes(line))
      assert.equal((await on(m)).code, 0)
      assert.doesNotMatch((await stepOf(m, ["--dry-run"])).out, /leaves out titles starting with/)
      assert.doesNotMatch(status(m).out, /leaves out titles starting with/)
    })

    test("line 8: a marker set in .env after auto on: a matching memo the agent spooled under the old marker is not filed, is removed from the spool and counted personal", async () => {
      const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
      setEnv(m, `INBOX_FOLDERS=${m.sb.inbox}`)
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      assert.equal(readAuto(m.key, m.sb.home)?.marker, "Personal")
      setEnv(m, `VOICE_MEMOS_PERSONAL_MARKER=Private\nINBOX_FOLDERS=${m.sb.inbox}`)
      addMemo(m.sb.home, PRIVATE)
      // the agent still leaves out "Personal" only (auto.json), so it spools the Private memo
      const t = await tickOf(m, { storeMtime: () => 4242 })
      assert.equal(t.outcome, "ok")
      assert.deepEqual(spool(m), ["M-PRIV.json", "M-PRIV.m4a"])
      const privBytes = fs.readFileSync(path.join(m.files.spool, "M-PRIV.m4a"))
      const s = await stepOf(m)
      assert.equal(s.code, 0, s.out + s.err)
      const lines = s.out.split("\n")
      const count = lines.findIndex(l => /^voice memos: \d+ filed into the inbox, /.test(l))
      assert.ok(count >= 0, s.out)
      assert.match(
        lines[count],
        /^voice memos: 0 filed into the inbox, 0 still being recorded or not synced, 1 personal left out, 0 held /
      )
      const mismatch = lines.indexOf(
        'voice memos: automatic intake leaves out titles starting with "Personal"; .env says "Private": npx dt-voice-memos auto on, to change it'
      )
      assert.ok(mismatch >= 0 && mismatch < count, `the mismatch line is not printed before the counts:\n${s.out}`)
      // nothing of it in the inbox, nor left in the spool
      const walk = (d: string): string[] =>
        fs.existsSync(d)
          ? fs
              .readdirSync(d, { withFileTypes: true })
              .flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
          : []
      const inbox = walk(m.sb.inbox)
      assert.ok(!inbox.some(f => /Private|M-PRIV/.test(f)), "the personal memo's name reached the inbox")
      assert.ok(!inbox.some(f => fs.readFileSync(f).equals(privBytes)), "the personal memo's bytes reached the inbox")
      assert.deepEqual(spool(m), [])
      // and it is not copied again: the next tick under the old marker does not spool it a second time
      const again = await tickOf(m, { storeMtime: () => 4343 })
      assert.equal(again.outcome, "ok")
      assert.deepEqual(spool(m), [])
    })
  }
)
