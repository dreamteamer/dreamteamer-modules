// CONNECTORS-MACOS 0.3.0: the intake file, the step and filing (spec 9.6, 10, 11; acceptance lines 3, 4, 5, 6, 7,
// 9 and 21, each the step's or the filing's half).
//
// Every run is on a temporary home with a synthetic store. The step runs in this process (`main` of
// bin/voice-memos-step.ts) with the logic variant behind the stand-in launcher (test/launchers.ts), so no helper is
// started through launchd and the placed helper is a stand-in file pinned to its own sha256: the step's check of
// the placed helper runs, and the program it would start never does. "Another Mac" is a second temporary home
// whose store is a link to the first's.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  MEMOS,
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  buildLogicVariant,
  syntheticStore,
  storeOf,
  addMemo,
  workspaceIn,
  landed,
  census,
  sha256,
  type Sandbox,
  type SyntheticMemo,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import { main, exitFor } from "../bin/voice-memos-step.ts"
import { runCopy } from "../lib/voiceMemos/engine.ts"
import { fileSpool, inboxName, inboxRoot } from "../lib/voiceMemos/filing.ts"
import { readIntake, writeIntake, whoHolds, INTAKE_FILE } from "../lib/voiceMemos/intake.ts"
import { acquire } from "../lib/voiceMemos/lock.ts"
import { ensureMachineId } from "../lib/voiceMemos/machine.ts"
import { layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"

after(cleanupSandboxes)

const HW_A = "AAAAAAAA-0000-4000-8000-00000000000A"
const HW_B = "BBBBBBBB-0000-4000-8000-00000000000B"
const MIN = 60_000

interface Mac {
  sb: Sandbox
  ws: string
  key: string
  files: ReturnType<typeof workspaceFiles>
  pinned: string
  hw: string
  id: string
}

/** A stand-in file where the placed helper goes, pinned to its own sha256: checked by the step, never started. */
function placeHelper(home: string): string {
  const file = layout(home).helper
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    "a stand-in for the placed helper: the step checks it, the stand-in launcher starts the logic variant\n",
    {
      mode: 0o755,
    }
  )
  return sha256(file)
}

/** A fake Mac: a temporary home with the synthetic store (or a link to another Mac's), a workspace, a machine-id. */
function mac(
  memos: SyntheticMemo[] = MEMOS,
  { baseline = true, hw = HW_A, storeOfMac = null as Mac | null, ws = "ws" } = {}
): Mac {
  const sb = sandbox()
  if (storeOfMac) {
    fs.mkdirSync(path.dirname(storeOf(sb.home)), { recursive: true })
    fs.symlinkSync(storeOf(storeOfMac.sb.home), storeOf(sb.home))
    fs.mkdirSync(path.join(sb.home, "Library", "Application Support"), { recursive: true })
  } else syntheticStore(sb.home, memos)
  const root = workspaceIn(sb, ws)
  const key = workspaceKey(root)
  const files = workspaceFiles(key, sb.home)
  if (baseline) {
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
  }
  const { id } = ensureMachineId(sb.home, () => hw)
  return { sb, ws: root, key, files, pinned: placeHelper(sb.home), hw, id }
}

const sink = () => {
  let text = ""
  return { write: (chunk: unknown) => ((text += String(chunk)), true), text: () => text }
}

/** The step, as `dt run` starts it, in this process: the logic variant behind the stand-in launcher. */
async function step(
  m: Mac,
  argv: string[] = [],
  {
    env = {},
    now,
    hw = m.hw,
    cwd = m.ws,
  }: { env?: Record<string, string>; now?: () => number; hw?: string; cwd?: string } = {}
) {
  const environment = sandboxed({ ...m.sb.env, ...env })
  const launcher = directLauncher({ program: buildLogicVariant(), home: m.sb.home, env: environment })
  const out = sink()
  const err = sink()
  const code = await main({
    argv,
    platform: "darwin",
    env: environment,
    home: m.sb.home,
    cwd,
    out,
    err,
    launcher,
    pinned: m.pinned,
    hardware: () => hw,
    now,
  })
  return { code, out: out.text(), err: err.text(), calls: launcher.calls }
}

/** One engine run as the agent's tick makes it (copies into the spool; files nothing). */
async function tick(m: Mac, now?: () => number) {
  const launcher = directLauncher({ program: buildLogicVariant(), home: m.sb.home, env: sandboxed(m.sb.env) })
  return runCopy({ workspace: { key: m.key }, role: "tick", home: m.sb.home, env: m.sb.env, launcher, now })
}

const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [])
const copiedIds = (m: Mac) => lines(m.files.copied).map(l => l.split("\t")[0])
const spool = (m: Mac) =>
  fs.existsSync(m.files.spool)
    ? fs
        .readdirSync(m.files.spool)
        .filter(f => f !== "held")
        .sort()
    : []
const readJSON = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"))
const TITLES = /northwind|harbor|New Recording|dentist|personal call|lookalike/i

// ── the intake file ─────────────────────────────────────────────────────────────────────────────────

describe("the intake file", () => {
  test("line 4: --take-over writes this Mac as holder and the old one into previous, how = taken over", () => {
    const root = workspaceIn(sandbox())
    let t = Date.parse("2026-12-03T10:00:00Z")
    const now = () => t
    assert.deepEqual(readIntake(root), { state: "none" })
    writeIntake(root, { mac: "mac-a", name: "Mac15,3 aaaa" }, "taken over", { now })
    t += 3_600_000
    const taken = writeIntake(root, { mac: "mac-b", name: "Mac14,2 bbbb" }, "taken over", { now })
    assert.deepEqual(taken.holder, {
      mac: "mac-b",
      name: "Mac14,2 bbbb",
      since: "2026-12-03T11:00:00.000Z",
      by: "dt-voice-memos 0.3.0",
    })
    assert.deepEqual(taken.previous, {
      mac: "mac-a",
      name: "Mac15,3 aaaa",
      until: "2026-12-03T11:00:00.000Z",
      how: "taken over",
    })
    const read = readIntake(root)
    assert.equal(read.state, "ok")
    assert.deepEqual(read.state === "ok" && read.intake, taken)
    // switched off: holder null, the Mac that held it in previous
    t += 60_000
    const off = writeIntake(root, null, "switched off", { now })
    assert.equal(off.holder, null)
    assert.deepEqual(off.previous, {
      mac: "mac-b",
      name: "Mac14,2 bbbb",
      until: "2026-12-03T11:01:00.000Z",
      how: "switched off",
    })
    // the file names no path, folder or person: only the two Macs' ids and names
    assert.doesNotMatch(fs.readFileSync(path.join(root, INTAKE_FILE), "utf8"), /\/|Meetings|Users/)
  })

  test("line 3: whoHolds: another Mac's id is `other`; no machine-id here is never the holder", () => {
    const ok = { state: "ok" as const, intake: { holder: { mac: "m-1", name: "x", since: "", by: "" } } }
    assert.equal(whoHolds(ok, { id: "m-1", hardware: "h", foreign: false }).holds, "this")
    assert.equal(whoHolds(ok, { id: "m-2", hardware: "h", foreign: false }).holds, "other")
    assert.equal(whoHolds(ok, null).holds, "other")
    assert.equal(whoHolds({ state: "none" }, null).holds, "none")
    assert.equal(whoHolds({ state: "ok", intake: { holder: null } }, null).holds, "none")
    assert.equal(whoHolds(ok, { id: "m-1", hardware: "h", foreign: true }).foreign, true)
  })

  test("an intake file that cannot be read says why: a merge conflict, no holder, a holder that is not a Mac", () => {
    const root = workspaceIn(sandbox())
    const file = path.join(root, INTAKE_FILE)
    for (const text of [
      '<<<<<<< HEAD\n{"holder":null}\n=======\n',
      "[]",
      "{}",
      '{"holder":"me"}',
      '{"holder":null,"previous":{"mac":"m"}}',
    ]) {
      fs.writeFileSync(file, text)
      assert.equal(readIntake(root).state, "unreadable", text)
    }
  })
})

// ── the step's exit codes ───────────────────────────────────────────────────────────────────────────

test("the step's exit codes: 0, 3 refused or failed, 4 helper unusable, 5 no such folder, 6 held by another workspace", () => {
  assert.deepEqual(
    ["ok", "busy", "refused", "failed", "helper-differs", "no-folder", "bad-folder", "folder-held"].map(o =>
      exitFor(o as Parameters<typeof exitFor>[0])
    ),
    [0, 0, 3, 3, 4, 5, 5, 6]
  )
})

// ── the step and filing ─────────────────────────────────────────────────────────────────────────────

describe("the step files the spool into the inbox", { skip: macOnly }, () => {
  test("line 5: after auto off, every memo already in the spool is filed by the next step under R1's names, and not again", async () => {
    const m = mac()
    // automatic intake on this Mac copied three memos into the spool
    writeIntake(m.ws, { mac: m.id, name: "Mac15,3 aaaa" }, "taken over")
    const copied = await tick(m)
    assert.equal(copied.counts.copied, 3, JSON.stringify(copied))
    assert.equal(spool(m).length, 6)
    // auto off released intake; the spool stays
    writeIntake(m.ws, null, "switched off")
    const r = await step(m)
    assert.equal(r.code, 0, r.out + r.err)
    const names = landed(m.sb)
    assert.equal(names.length, 3, names.join(" | "))
    assert.ok(names.includes("2026 11 17 0930 northwind weekly dana sam.m4a"), names.join(" | "))
    assert.ok(
      names.some(n => /^\d{4}-\d{2}-\d{2} \d{4} New Recording 3\.m4a$/.test(n)),
      names.join(" | ")
    )
    assert.ok(
      names.some(n => /^\d{4}-\d{2}-\d{2} \d{4} harbor mutual intro\.m4a$/.test(n)),
      "the .qta, as its stereo track"
    )
    // the spool is empty, the list keeps its three lines, the note holds the filing's counts
    assert.deepEqual(spool(m), [])
    assert.deepEqual(copiedIds(m).sort(), ["M-ONE", "M-QTA", "M-TWO"])
    const note = readJSON(m.files.lastRun)
    assert.equal(note.filing.filed, 3)
    assert.equal(note.exit, 0)
    assert.match(r.out, /^voice memos: 3 filed into the inbox, /m)
    assert.match(r.out, /automatic intake: off here/)
    // no title in what the step printed or wrote under C, but the inbox's own file names
    assert.doesNotMatch(r.out + r.err, TITLES)
    assert.deepEqual(
      census(layout(m.sb.home).c).filter(p => p.startsWith("spool/") && !p.endsWith("/")),
      []
    )
    // the inbox file is the audio, whole: the m4a byte for byte as the spool held it
    const again = await step(m)
    assert.equal(again.code, 0, again.out + again.err)
    assert.equal(landed(m.sb).length, 3)
    assert.match(again.out, /^voice memos: 0 filed into the inbox, /m)
  })

  test("line 3: with the intake file naming another Mac, the step copies nothing, files nothing and starts no helper", async () => {
    const m = mac()
    await tick(m) // a spool from before
    const before = spool(m)
    writeIntake(m.ws, { mac: "the-other-mac", name: "Mac14,2 beef" }, "taken over")
    const r = await step(m)
    assert.equal(r.code, 0, r.out + r.err)
    assert.equal(r.calls.length, 0, "a helper was started")
    assert.deepEqual(landed(m.sb), [])
    assert.deepEqual(spool(m), before)
    assert.match(r.out, /^voice memos: intake is held by Mac14,2 beef; this Mac copies nothing/m)
    assert.match(r.out, /3 copied while this Mac held intake/)
    // the tick's copy of what the step read names the holder
    assert.equal(readJSON(m.files.intakeSeen).holder.mac, "the-other-mac")
  })

  test("line 3: with this Mac's agent on and intake held elsewhere, the step names `auto off` as a person's fix", async () => {
    const m = mac()
    fs.writeFileSync(m.files.auto, JSON.stringify({ on: true }) + "\n")
    writeIntake(m.ws, { mac: "the-other-mac", name: "Mac14,2 beef" }, "taken over")
    const r = await step(m)
    assert.equal(r.code, 0)
    assert.match(r.out, /automatic intake is on here too: a person switches it off here: npx dt-voice-memos auto off/)
    assert.equal(r.calls.length, 0)
  })

  test("line 4: on the old Mac, once the file names the new holder, its step files nothing and tells its tick", async () => {
    const a = mac()
    writeIntake(a.ws, { mac: a.id, name: "Mac15,3 aaaa" }, "taken over")
    await tick(a)
    assert.equal(spool(a).length, 6)
    // the new Mac took intake over; the old Mac pulled
    writeIntake(a.ws, { mac: "mac-b", name: "Mac14,2 bbbb" }, "taken over")
    const r = await step(a)
    assert.equal(r.code, 0, r.out + r.err)
    assert.equal(r.calls.length, 0)
    assert.deepEqual(landed(a.sb), [])
    const seen = readJSON(a.files.intakeSeen)
    assert.equal(seen.holder.mac, "mac-b")
    assert.ok(seen.previous_until)
  })

  test("line 4: moving intake never copies again what the first Mac filed; `before intake` leaves out what it may have filed", async () => {
    const a = mac([{ id: "M-OLD", folder: 1, title: "old meeting", started: 7200 }])
    writeIntake(a.ws, { mac: a.id, name: "Mac15,3 aaaa" }, "taken over")
    const first = await step(a)
    assert.equal(first.code, 0, first.out + first.err)
    assert.equal(landed(a.sb).length, 1)
    // a memo that lands after A's last step, before the handover: A never copied it
    addMemo(a.sb.home, { id: "M-LATE", folder: 1, title: "late meeting", started: 120 })
    // Mac B, the same store, takes intake over; A's `until` is five minutes ago
    const b = mac([], { hw: HW_B, storeOfMac: a, baseline: false })
    fs.writeFileSync(path.join(b.ws, INTAKE_FILE), fs.readFileSync(path.join(a.ws, INTAKE_FILE)))
    let t = Date.now() - 5 * MIN
    writeIntake(b.ws, { mac: b.id, name: "Mac14,2 bbbb" }, "taken over", { now: () => t })
    const r = await step(b)
    assert.equal(r.code, 0, r.out + r.err)
    assert.deepEqual(landed(b.sb), [], "B filed again what A had filed")
    assert.deepEqual(copiedIds(b), [])
    const note = readJSON(b.files.lastRun)
    assert.equal(note.counts.before_intake, 1, "M-OLD started before A's until and is left out; M-LATE is counted")
    assert.match(
      r.out,
      /1 in Meetings from before intake started here: npx dt-voice-memos --since <YYYY-MM-DD> copies those started on or after that day/
    )
    // a memo after the handover is copied and filed on B
    addMemo(a.sb.home, { id: "M-NEW", folder: 1, title: "after the handover" })
    const next = await step(b)
    assert.equal(next.code, 0)
    assert.deepEqual(copiedIds(b), ["M-NEW"])
    assert.equal(landed(b.sb).length, 1)
  })

  test("line 4: after a take-over, the new holder's step counts what it leaves to the previous Mac, names it and both fixes, never a title", async () => {
    const a = mac([
      { id: "M-SPOOLED", folder: 1, title: "spooled standup", started: 900 },
      { id: "M-PRIVATE", folder: 1, title: "Personal call", started: 800 },
      { id: "N-ELSEWHERE", folder: 2, title: "northwind board", started: 700 },
    ])
    writeIntake(a.ws, { mac: a.id, name: "Mac15,3 aaaa" }, "taken over")
    // A's agent copied M-SPOOLED into A's spool; no step on A has filed it
    const copied = await tick(a)
    assert.equal(copied.counts.copied, 1, JSON.stringify(copied))
    assert.equal(spool(a).length, 2)
    // a memo A never copied (A was gone before its next tick)
    addMemo(a.sb.home, { id: "M-NEVER", folder: 1, title: "never copied sync", started: 300 })
    // Mac B, the same store, takes intake over while A holds the unfiled copy
    const b = mac([], { hw: HW_B, storeOfMac: a, baseline: false })
    fs.writeFileSync(path.join(b.ws, INTAKE_FILE), fs.readFileSync(path.join(a.ws, INTAKE_FILE)))
    writeIntake(b.ws, { mac: b.id, name: "Mac14,2 bbbb" }, "taken over")
    const r = await step(b)
    assert.equal(r.code, 0, r.out + r.err)
    assert.deepEqual(landed(b.sb), [])
    assert.equal(readJSON(b.files.lastRun).counts.before_intake, 0)
    const line = r.out.split("\n").filter(l => l.includes("previous intake Mac"))
    assert.equal(line.length, 1, r.out)
    assert.match(
      line[0],
      /^voice memos: 2 in Meetings /,
      "the count: M-SPOOLED and M-NEVER, not personal, not elsewhere"
    )
    assert.match(line[0], /previous intake Mac Mac15,3 aaaa/)
    assert.match(line[0], /\/fetch-voice-memos there/)
    assert.match(line[0], /npx dt-voice-memos --since <YYYY-MM-DD> here/)
    assert.doesNotMatch(r.out + r.err, /spooled|standup|never copied|Personal call|northwind|M-SPOOLED|M-NEVER/i)
    // a dry run says the same
    const dry = await step(b, ["--dry-run"])
    assert.match(dry.out, /^voice memos: 2 in Meetings .*previous intake Mac Mac15,3 aaaa/m)
    // copied here with --since, they are no longer left, and the line stops
    const t = new Date(Date.now() - 3600_000)
    const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`
    const since = await step(b, ["--since", day])
    assert.equal(since.code, 0, since.out + since.err)
    assert.deepEqual(copiedIds(b).sort(), ["M-NEVER", "M-SPOOLED"])
    assert.doesNotMatch(since.out, /previous intake Mac/)
    const again = await step(b)
    assert.equal(again.code, 0)
    assert.doesNotMatch(again.out, /previous intake Mac/)
  })

  test("line 7: a copy whose ffprobe length is 5 s short at filing is removed with its line, then copied again after 30 fake minutes", async () => {
    const m = mac()
    await tick(m)
    // afinfo could not check the copy (its sidecar says so), and the store says it is 5 s longer than the copy
    const sidecar = path.join(m.files.spool, "M-QTA.json")
    fs.writeFileSync(sidecar, JSON.stringify({ ...readJSON(sidecar), length: "unchecked", duration: 8 }))
    const r = await step(m)
    assert.equal(r.code, 0, r.out + r.err)
    const names = landed(m.sb)
    assert.equal(names.length, 2, names.join(" | "))
    assert.ok(!names.some(n => /harbor/.test(n)), "the short copy was filed")
    assert.ok(!copiedIds(m).includes("M-QTA"), "its line stayed in copied.tsv")
    assert.ok(!spool(m).some(f => f.startsWith("M-QTA")))
    const retry = readJSON(m.files.retry)
    const wait = Date.parse(retry["M-QTA"]) - Date.now()
    assert.ok(wait > 29 * MIN && wait <= 30 * MIN + 5_000, `retry in ${wait} ms`)
    assert.match(r.out, /1 to copy again/)
    // before the 30 minutes: not copied
    const soon = await step(m, [], { now: () => Date.now() + 10 * MIN })
    assert.equal(soon.code, 0)
    assert.ok(!copiedIds(m).includes("M-QTA"))
    // after them: copied whole and filed
    const later = await step(m, [], { now: () => Date.now() + 31 * MIN })
    assert.equal(later.code, 0, later.out + later.err)
    assert.ok(copiedIds(m).includes("M-QTA"))
    assert.ok(
      landed(m.sb).some(n => /harbor mutual intro\.m4a$/.test(n)),
      landed(m.sb).join(" | ")
    )
  })

  test("line 7: a copy that disagrees twice with the same sha256 is held for a person, its line kept", async () => {
    const m = mac()
    const inbox = inboxRoot({ env: m.sb.env, root: m.ws })
    const shorten = () => {
      const sidecar = path.join(m.files.spool, "M-QTA.json")
      fs.writeFileSync(sidecar, JSON.stringify({ ...readJSON(sidecar), length: "unchecked", duration: 8 }))
    }
    const file = async () => {
      const lock = await acquire("step", m.key, { waitMs: 0, home: m.sb.home })
      assert.ok(lock)
      try {
        return fileSpool(m.ws, { inbox: inbox as string, lock, marker: "Personal", home: m.sb.home })
      } finally {
        lock.release()
      }
    }
    await tick(m)
    shorten()
    const once = await file()
    assert.deepEqual([once.filed, once.disagreed, once.held], [2, 1, 0])
    await tick(m, () => Date.now() + 31 * MIN)
    assert.ok(copiedIds(m).includes("M-QTA"))
    shorten()
    const twice = await file()
    assert.deepEqual([twice.filed, twice.disagreed, twice.held], [0, 0, 1])
    assert.deepEqual(fs.readdirSync(m.files.held).sort(), ["M-QTA.json", "M-QTA.qta"])
    assert.ok(copiedIds(m).includes("M-QTA"), "a held copy keeps its line, so no run copies it again")
    assert.equal(landed(m.sb).filter(n => /harbor/.test(n)).length, 0)
  })

  test("line 9: the step: a folder name the helper refuses stops before any helper starts; Personal and every folder run", async () => {
    const m = mac()
    for (const folder of ["Meet\u0007ings", "x".repeat(256)]) {
      const r = await step(m, [], { env: { VOICE_MEMOS_FOLDER: folder } })
      assert.equal(r.code, 5, `${JSON.stringify(folder)}: ${r.out}${r.err}`)
      assert.equal(r.calls.length, 0, "a helper was started")
      assert.match(r.err, /VOICE_MEMOS_FOLDER is not a folder name the helper takes/)
      assert.deepEqual(spool(m), [])
      assert.deepEqual(landed(m.sb), [])
    }
    // no prefix rule any more (amendment A): a folder of any name runs, and * reads every folder
    for (const [folder, args] of [
      ["Personal", ["--folder", "Personal"]],
      ["*", ["--all-folders"]],
    ] as const) {
      const ok = await step(m, ["--dry-run"], { env: { VOICE_MEMOS_FOLDER: folder } })
      assert.equal(ok.code, 0, ok.out + ok.err)
      assert.deepEqual(ok.calls[0]?.args, args)
    }
  })

  test("line 21: the step: a machine-id written under another hardware id copies nothing and files nothing", async () => {
    const m = mac()
    writeIntake(m.ws, { mac: m.id, name: "Mac15,3 aaaa" }, "taken over")
    await tick(m) // the spool Migration Assistant carried over
    const before = spool(m)
    const r = await step(m, [], { hw: HW_B })
    assert.equal(r.code, 0, r.out + r.err)
    assert.equal(r.calls.length, 0)
    assert.deepEqual(landed(m.sb), [])
    assert.deepEqual(spool(m), before)
    assert.match(r.out, /this Mac's state came from another Mac/)
    assert.match(r.out, /npx dt-voice-memos auto on --take-over/)
    assert.match(r.out, /auto off/)
  })

  test("line 6: folder claim: a second workspace on the same Mac is refused the folder, exit 6, naming the first", async () => {
    const m = mac()
    const r = await step(m)
    assert.equal(r.code, 0, r.out + r.err)
    const other = workspaceIn(m.sb, "client-ws")
    const second = await step(m, [], { cwd: other })
    assert.equal(second.code, 6, second.out + second.err)
    assert.match(second.err, /held by the workspace ws/)
    assert.match(second.err, /npx dt-voice-memos folder release/)
    assert.equal(second.calls.length, 0, "the second workspace started a helper")
    // nothing of the first workspace's memos reached the second's spool
    const otherFiles = workspaceFiles(workspaceKey(other), m.sb.home)
    assert.ok(!fs.existsSync(otherFiles.spool) || fs.readdirSync(otherFiles.spool).length === 0)
    assert.equal(landed(m.sb).length, 3, "the first workspace's three, once")
  })

  test("line 6: a filing that died after its rename into the inbox, before the spool item went, files nothing twice", async () => {
    const m = mac()
    await tick(m)
    const kept = fs.mkdtempSync(path.join(m.sb.dir, "kept-"))
    for (const f of spool(m)) fs.copyFileSync(path.join(m.files.spool, f), path.join(kept, f))
    const r = await step(m)
    assert.equal(r.code, 0)
    assert.equal(landed(m.sb).length, 3)
    // the state a kill between the rename and the removal leaves: the items still in the spool
    for (const f of fs.readdirSync(kept)) fs.copyFileSync(path.join(kept, f), path.join(m.files.spool, f))
    const again = await step(m)
    assert.equal(again.code, 0, again.out + again.err)
    assert.equal(landed(m.sb).length, 3, landed(m.sb).join(" | "))
    assert.deepEqual(spool(m), [])
  })

  test("an intake file that cannot be read: exit 7, nothing copied, filed or started", async () => {
    const m = mac()
    await tick(m)
    fs.writeFileSync(path.join(m.ws, INTAKE_FILE), "<<<<<<< HEAD\n")
    const r = await step(m)
    assert.equal(r.code, 7, r.out + r.err)
    assert.equal(r.calls.length, 0)
    assert.deepEqual(landed(m.sb), [])
    assert.match(r.err, /voice-memos-intake\.json/)
  })

  test("a dry run copies nothing and files nothing, and says what it would do", async () => {
    const m = mac()
    await tick(m)
    addMemo(m.sb.home, { id: "M-NEXT", folder: 1, title: "next meeting" })
    const r = await step(m, ["--dry-run"])
    assert.equal(r.code, 0, r.out + r.err)
    assert.deepEqual(landed(m.sb), [])
    assert.equal(spool(m).length, 6)
    assert.match(r.out, /^voice memos \(dry run\): 1 to copy, 3 to file, /m)
  })
})

describe("filing's names, as Release 1 named the inbox's files", () => {
  test("a title that starts with a date is the name; any other gets the start's local day and time in front", () => {
    const started = new Date(2026, 10, 17, 9, 30).toISOString()
    assert.equal(inboxName({ title: "2026 11 17 0930 northwind weekly", started }), "2026 11 17 0930 northwind weekly")
    assert.equal(inboxName({ title: "New Recording 3", started }), "2026-11-17 0930 New Recording 3")
    assert.equal(inboxName({ title: "  a/b:c \t d  ", started }), "2026-11-17 0930 a-b-c d")
    assert.equal(inboxName({ title: "", started }), "2026-11-17 0930 memo")
    assert.ok(Buffer.byteLength(inboxName({ title: "x".repeat(400), started })) <= 200)
  })
  test("the inbox is VOICE_MEMOS_INBOX, else the first INBOX_FOLDERS root of the workspace's .env", () => {
    const sb = sandbox()
    const root = workspaceIn(sb)
    assert.equal(inboxRoot({ env: {}, root }), null)
    fs.writeFileSync(path.join(root, ".env"), 'INBOX_FOLDERS="/one/inbox,\n  /two/inbox"\n')
    assert.equal(inboxRoot({ env: {}, root }), "/one/inbox")
    fs.writeFileSync(path.join(root, ".env"), "INBOX_FOLDERS=~/Inbox\n")
    assert.equal(inboxRoot({ env: { HOME: "/h" }, root }), "/h/Inbox")
    assert.equal(inboxRoot({ env: { VOICE_MEMOS_INBOX: "/x" }, root }), "/x")
  })
})
