// CONNECTORS-MACOS 0.4.0: the setup unit `macos-voice-memos`, what `dt doctor` and `dt status` say (cr-modules-020
// Task 6; spec 18 as amended by 23.4). Acceptance line 16 (each row in each state; Login Items from a stand-in that
// answers in Task 0's captured format; the folder row names only this workspace's folder; reading starts no helper,
// opens no file of the store and asks nothing; `dt status` prints one line) and 18 (off a Mac, and without the
// connector), and the doctor's halves of lines 3 (the row names the holder), 4 (blocked with `auto off`), 21 (a Mac
// whose state came from another Mac), 24 (the folder row names the folder the setting chooses, and a `*` folder as a
// line), 25 (automatic intake reads off after an install) and 26 (the agent reads another folder than .env).
//
// Release 1's file, rewritten: the rows about a helper built and signed on the Mac (`macos.helper-hardening`, the
// `codesign` reads) went with the build. Every home is a temporary one (test/helpers.ts, test/fakeMac.ts); the unit
// runs in this process with a stand-in for the commands it runs, except through the engine on a packed install.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { macOnly, sandbox, sandboxed, cleanupSandboxes, sha256, buildMarkerHelper } from "./helpers.ts"
import { mac, placeShipped, firstRead, HW_A, HW_B, type Mac } from "./fakeMac.ts"
import { UNIT_ID, SETUP_UNIT, inspect, plan, type Options } from "../lib/voiceMemosSetup.ts"
import { CSRUTIL, spawnRun, systemProtection, type Run } from "../lib/helper.ts"
import { agentLabel, autoStatus } from "../lib/voiceMemos/auto.ts"
import { machineState } from "../lib/voiceMemos/machine.ts"
import { pinnedSha256 } from "../lib/voiceMemos/engine.ts"
import { layout, storeFolder, LEGACY, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"
import { STAR_FOLDER_LINE } from "../lib/voiceMemos/folder.ts"
import {
  virginWorkspace,
  installPacked,
  closure,
  run as dt,
  pkgOf,
  packedFiles,
  cleanup,
} from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)
const offMac = process.platform !== "darwin"
const STATUSES = ["ready", "configured", "unverified", "missing", "blocked"]
const NOW = Date.parse("2026-12-04T10:00:00.000Z")
const FIXTURE_DISABLED = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "print-disabled.txt"), "utf8")

interface Row {
  id: string
  status: string
  title: string
  detail: string
  fix?: string
  evidence?: Record<string, unknown>
}

interface World {
  sip?: string | null
  loaded?: boolean
  /** the agent's label switched off in Login Items */
  loginItemOff?: boolean
  /** what git status --porcelain prints for the intake file */
  dirty?: boolean
}

/** A stand-in for the commands the unit runs: csrutil, launchctl print / print-disabled, git status. */
function stand(m: Mac, w: World = {}) {
  const calls: string[][] = []
  const label = agentLabel(m.key)
  const run: Run = (command, args) => {
    calls.push([command, ...args])
    if (command === CSRUTIL) {
      const sip = w.sip === undefined ? "enabled" : w.sip
      return sip == null
        ? { status: 1, stdout: "", stderr: "csrutil: failed\n" }
        : { status: 0, stdout: `System Integrity Protection status: ${sip}.\n`, stderr: "" }
    }
    if (command === "launchctl" && args[0] === "print")
      return w.loaded ? { status: 0, stdout: "state = running\n", stderr: "" } : { status: 113, stdout: "", stderr: "" }
    if (command === "launchctl" && args[0] === "print-disabled") {
      // Task 0's captured format, with this agent's line among the others
      const ours = `\t\t"${label}" => ${w.loginItemOff ? "disabled" : "enabled"}`
      return { status: 0, stdout: FIXTURE_DISABLED.replace(/(disabled services = \{\n)/, `$1${ours}\n`), stderr: "" }
    }
    if (command === "git") return { status: 0, stdout: w.dirty ? " M voice-memos-intake.json\n" : "", stderr: "" }
    return { status: 127, stdout: "", stderr: `not expected: ${command}` }
  }
  return { run, calls }
}

const optionsOf = (m: Mac, w: World = {}, over: Partial<Options> = {}) => ({
  platform: "darwin",
  run: stand(m, w).run,
  hardware: () => m.hw,
  pinned: m.pinned,
  uid: 501,
  now: () => NOW,
  ...over,
})
const ctxOf = (m: Mac, env: Record<string, string> = {}) => ({
  root: m.ws,
  env: sandboxed({ ...m.env, ...env }),
  receiptDir: path.join(m.sb.dir, ".dreamteamer", "setup", UNIT_ID),
})
const rowsOf = (m: Mac, w: World = {}, env: Record<string, string> = {}, over: Partial<Options> = {}) =>
  inspect(ctxOf(m, env), optionsOf(m, w, over)).checks as Row[]
const row = (rows: Row[], id: string) => rows.find(r => r.id === id) as Row
const ids = (rows: Row[]) => rows.map(r => r.id)
const wellFormed = (rows: Row[]) => {
  for (const r of rows) {
    assert.ok(STATUSES.includes(r.status), `${r.id}: status ${r.status}`)
    assert.ok(r.title && typeof r.detail === "string" && r.detail !== "", `${r.id}: no title or detail`)
    if (["missing", "unverified", "blocked"].includes(r.status))
      assert.ok(r.fix && r.fix.length > 10, `${r.id} is ${r.status} and names no fix`)
  }
}
const setEnv = (m: Mac, text: string) => fs.writeFileSync(path.join(m.ws, ".env"), text)
function lastRun(m: Mac, over: Record<string, unknown> = {}) {
  fs.mkdirSync(m.files.dir, { recursive: true })
  fs.writeFileSync(
    m.files.lastRun,
    JSON.stringify({
      instant: "2026-12-04T08:15:00.000Z",
      role: "step",
      outcome: "ok",
      folder: "Meetings",
      dry_run: true,
      counts: {
        copied: 0,
        already: 2,
        personal: 0,
        unsettled: 1,
        absent: 0,
        disagreed: 0,
        before_intake: 0,
        in_spool: 0,
      },
      folder_memos: 3,
      helper_sha256: m.pinned,
      ...over,
    }) + "\n"
  )
}
function autoOn(m: Mac, over: Record<string, unknown> = {}) {
  fs.mkdirSync(m.files.dir, { recursive: true })
  fs.writeFileSync(
    m.files.auto,
    JSON.stringify({
      on: true,
      folder: "Meetings",
      marker: "Personal",
      version: "0.4.0",
      node: process.execPath,
      workspace: "ws",
      ...over,
    }) + "\n"
  )
}
const thisMac = (m: Mac) => machineState(m.sb.home, () => m.hw)!.id
function intake(m: Mac, holder: { mac: string; name: string } | null | "broken") {
  const file = path.join(m.ws, "voice-memos-intake.json")
  if (holder === "broken") return fs.writeFileSync(file, "<<<<<<< HEAD\n{\n")
  fs.writeFileSync(
    file,
    JSON.stringify({ holder: holder && { ...holder, since: "2026-12-01T09:00:00.000Z", by: "dt-voice-memos 0.4.0" } }) +
      "\n"
  )
}
function spoolItem(m: Mac, id: string, copiedAgoMs: number, dir = m.files.spool) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, `${id}.json`),
    JSON.stringify({ id, ext: "m4a", sha256: "0".repeat(64), copied: new Date(NOW - copiedAgoMs).toISOString() }) + "\n"
  )
  fs.writeFileSync(path.join(dir, `${id}.m4a`), "audio\n")
}

// ── the unit ───────────────────────────────────────────────────────────────────────────────────────

describe("the unit", () => {
  test("is one read-only unit: an id, no inputs, inspect and plan, and no apply", () => {
    assert.equal(UNIT_ID, "macos-voice-memos")
    assert.equal(SETUP_UNIT.id, UNIT_ID)
    assert.equal(SETUP_UNIT.version, 1)
    assert.deepEqual(SETUP_UNIT.inputs, [])
    assert.equal(SETUP_UNIT.inspect, inspect)
    assert.equal(SETUP_UNIT.plan, plan)
    assert.ok(!("apply" in SETUP_UNIT), "a unit that only reads has nothing to apply")
    assert.notEqual(inspect.constructor.name, "AsyncFunction")
  })
})

describe("line 18: off a Mac, and without the connector", () => {
  test("line 18: off a Mac: one row, configured, nothing blocked, nothing run", () => {
    const sb = sandbox()
    for (const platform of ["linux", "win32"]) {
      const calls: string[][] = []
      const rows = inspect(
        { root: sb.dir, env: sandboxed({ ...sb.env }) },
        { platform, run: (c, a) => (calls.push([c, ...a]), { status: 0, stdout: "", stderr: "" }) }
      ).checks as Row[]
      assert.deepEqual(ids(rows), ["macos.platform"])
      assert.equal(rows[0].status, "configured")
      assert.match(rows[0].detail, /not a Mac, nothing to set up here/)
      assert.match(rows[0].detail, /\/fetch-voice-memos is skipped/)
      assert.equal(rows[0].fix, undefined)
      assert.deepEqual(calls, [])
    }
  })

  test("line 18: without the connector, dt doctor and dt status name no macos-voice-memos unit, and doctor --strict exits as before", () => {
    const sb = sandbox()
    const env = sandboxed({ ...sb.env })
    const without = virginWorkspace()
    installPacked(without, [...closure("recordings")])
    assert.equal(dt(without, ["compile"]).status, 0)
    const doctor = dt(without, ["doctor"], env)
    assert.doesNotMatch(doctor.stdout, /macos-voice-memos/)
    assert.doesNotMatch(dt(without, ["status"], env).stdout, /macos-voice-memos/)
  })
})

// ── line 16: each row in each state ───────────────────────────────────────────────────────────────

describe("line 16: each row in each state", { skip: macOnly }, () => {
  test("line 16: a Mac that never ran 0.4.0: helper missing with setup; every other row says what it can; all well formed", () => {
    const m = mac()
    fs.rmSync(layout(m.sb.home).helperDir, { recursive: true, force: true })
    const rows = rowsOf(m, {}, {}, { pinned: pinnedSha256() })
    wellFormed(rows)
    assert.deepEqual(ids(rows), [
      "macos.platform",
      "macos.tools",
      "macos.helper",
      "macos.old-helper",
      "macos.system-protection",
      "macos.voice-memos-folder",
      "macos.voice-memos-access",
      "macos.voice-memos-auto",
      "macos.voice-memos-intake",
      "macos.voice-memos-spool",
    ])
    assert.equal(row(rows, "macos.helper").status, "missing")
    assert.match(row(rows, "macos.helper").fix ?? "", /npx dt-voice-memos setup/)
    assert.equal(row(rows, "macos.old-helper").status, "ready")
    assert.equal(row(rows, "macos.voice-memos-access").status, "unverified")
    assert.equal(row(rows, "macos.voice-memos-auto").detail, "off on this Mac")
    assert.equal(row(rows, "macos.voice-memos-spool").status, "ready")
  })

  test("line 16: tools: launchctl and afinfo there is configured; launchctl off PATH is blocked; ffmpeg only noted", () => {
    const m = mac()
    const ok = row(rowsOf(m), "macos.tools")
    assert.equal(ok.status, "configured", ok.detail)
    const empty = path.join(m.sb.dir, "empty-path")
    fs.mkdirSync(empty)
    const none = row(rowsOf(m, {}, { PATH: empty }), "macos.tools")
    assert.equal(none.status, "blocked")
    assert.match(none.detail, /launchctl/)
    assert.match(none.detail, /ffmpeg is not on PATH: only a \.qta memo needs it/)
  })

  test("line 16: helper: the pinned one is configured with its full sha256; another file is blocked with setup's fix; a link is blocked", () => {
    const m = mac()
    const good = row(rowsOf(m), "macos.helper")
    assert.equal(good.status, "configured")
    assert.ok(good.detail.startsWith(`helper 1, sha256 ${m.pinned}, equals the package's`), good.detail)
    fs.writeFileSync(layout(m.sb.home).helper, "another program\n")
    const other = row(rowsOf(m), "macos.helper")
    assert.equal(other.status, "blocked")
    assert.match(other.detail, /differs from the package's helper/)
    assert.match(
      other.fix ?? "",
      /removes that file and its Full Disk Access entry, then runs npx dt-voice-memos setup/
    )
    fs.rmSync(layout(m.sb.home).helper)
    fs.symlinkSync(path.join(m.sb.dir, "nowhere"), layout(m.sb.home).helper)
    const link = row(rowsOf(m), "macos.helper")
    assert.equal(link.status, "blocked")
    assert.match(link.detail, /not a file/)
  })

  test("line 16: line 13's doctor half: an earlier helper is blocked with the retire steps and names the old list; a list alone is configured with FORGET; none is ready", () => {
    const m = mac()
    fs.mkdirSync(path.dirname(LEGACY.helper(m.sb.home)), { recursive: true })
    fs.writeFileSync(LEGACY.helper(m.sb.home), "#!/bin/sh\n", { mode: 0o755 })
    fs.mkdirSync(path.dirname(LEGACY.list(m.sb.home)), { recursive: true })
    fs.writeFileSync(LEGACY.list(m.sb.home), "X\t2026-11-01\tname.m4a\n")
    const old = row(rowsOf(m), "macos.old-helper")
    assert.equal(old.status, "blocked")
    assert.ok(old.detail.includes(`an earlier helper at ${LEGACY.helper(m.sb.home)} (found at the default path)`))
    assert.ok(old.detail.includes(LEGACY.list(m.sb.home)))
    assert.match(old.fix ?? "", /voice-memos-helper/)
    assert.match(old.fix ?? "", /every workspace on this Mac to 0\.4\.0/)
    assert.match(old.fix ?? "", /RETIRE/)
    fs.rmSync(LEGACY.helper(m.sb.home))
    const list = row(rowsOf(m), "macos.old-helper")
    assert.equal(list.status, "configured")
    assert.match(list.fix ?? "", /FORGET/)
    fs.rmSync(LEGACY.list(m.sb.home))
    assert.equal(row(rowsOf(m), "macos.old-helper").status, "ready")
  })

  test("line 16: system protection on: configured; off: blocked, saying what it exposes and never asking to switch anything off; unknown: unverified", () => {
    const m = mac()
    const sip = (state: string | null) => row(rowsOf(m, { sip: state }), "macos.system-protection")
    assert.equal(sip("enabled").status, "configured")
    const off = sip("disabled")
    assert.equal(off.status, "blocked")
    assert.match(off.detail, /run its own code inside the helper/)
    assert.doesNotMatch(off.fix ?? "", /csrutil|disable|switch (it )?off|turn (it )?off/i)
    assert.match(off.fix ?? "", /Full Disk Access entry away/)
    for (const state of [null, "enabled (Custom Configuration)"]) {
      const unknown = sip(state)
      assert.equal(unknown.status, "unverified", String(state))
      assert.match(unknown.fix ?? "", /csrutil status/)
    }
    assert.equal(CSRUTIL, "/usr/bin/csrutil")
    const said = (stdout: string, status = 0) => systemProtection(() => ({ status, stdout, stderr: "" })).state
    assert.equal(said("System Integrity Protection status: enabled.\n"), "on")
    assert.equal(said("System Integrity Protection status: disabled.\n", 0), "off")
    assert.equal(said("System Integrity Protection status: enabled.\n", 1), "unknown")
  })

  test("line 16: the folder row: its count from the last read; no folder, a bad name, a folder held elsewhere are blocked; it names only this workspace's folder", () => {
    const m = mac()
    assert.equal(row(rowsOf(m), "macos.voice-memos-folder").detail, "Meetings (default) (not read yet)")
    lastRun(m)
    const counted = row(rowsOf(m), "macos.voice-memos-folder")
    assert.equal(counted.status, "configured")
    assert.equal(counted.detail, "Meetings (default), 3 live memos")
    assert.doesNotMatch(JSON.stringify(rowsOf(m)), /Northwind|Personal|northwind|dentist|New Recording/)
    // a note about another folder says nothing about this one
    setEnv(m, "VOICE_MEMOS_FOLDER=Personal\n")
    assert.equal(row(rowsOf(m), "macos.voice-memos-folder").detail, "Personal (not read yet)")
    lastRun(m, { folder: "Personal", outcome: "no-folder", folder_memos: undefined })
    const none = row(rowsOf(m), "macos.voice-memos-folder")
    assert.equal(none.status, "blocked")
    assert.match(none.detail, /^no folder named Personal/)
    assert.match(none.fix ?? "", /VOICE_MEMOS_FOLDER="\*" reads every folder/)
    lastRun(m, { folder: "Personal", outcome: "folder-held", holder: { key: "0".repeat(12), name: "client-ws" } })
    const held = row(rowsOf(m), "macos.voice-memos-folder")
    assert.equal(held.status, "blocked")
    assert.match(held.detail, /client-ws/)
    assert.match(held.fix ?? "", /folder release/)
    setEnv(m, "VOICE_MEMOS_FOLDER=Meet\u0007ings\n")
    lastRun(m, { folder: "Meet\u0007ings", outcome: "bad-folder" })
    assert.equal(row(rowsOf(m), "macos.voice-memos-folder").status, "blocked")
  })

  test("line 16: access: ready only when the helper placed now read the store, with the instant as evidence; refused is missing with the grant; failed is blocked; anything else unverified", () => {
    const m = mac()
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "unverified")
    lastRun(m)
    const ok = row(rowsOf(m), "macos.voice-memos-access")
    assert.equal(ok.status, "ready")
    assert.match(
      ok.detail,
      /^last read \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(dry run\) · 0 copied, 2 already, 1 not ready yet$/
    )
    assert.deepEqual(ok.evidence, { at: "2026-12-04T08:15:00.000Z" })
    lastRun(m, { helper_sha256: "f".repeat(64) })
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "unverified", "a read by another helper vouched")
    lastRun(m, { helper_sha256: undefined })
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "unverified", "a note naming no helper vouched")
    lastRun(m, { outcome: "refused", reason: "grant" })
    const refused = row(rowsOf(m), "macos.voice-memos-access")
    assert.equal(refused.status, "missing")
    assert.match(refused.fix ?? "", /Full Disk Access: add ".*dt-voice-memos-helper" and switch it on/)
    lastRun(m, { outcome: "failed" })
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "blocked")
    lastRun(m, { outcome: "busy" })
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "unverified")
    lastRun(m)
    fs.writeFileSync(layout(m.sb.home).helper, "replaced\n")
    assert.equal(row(rowsOf(m), "macos.voice-memos-access").status, "unverified", "a read by the old helper vouched")
  })

  test("line 16: access: the step's own note of a dry run names the helper it read with, and the row reads ready from it", async () => {
    const m = mac()
    await firstRead(m)
    const note = JSON.parse(fs.readFileSync(m.files.lastRun, "utf8"))
    assert.equal(note.helper_sha256, m.pinned)
    const access = row(rowsOf(m), "macos.voice-memos-access")
    assert.equal(access.status, "ready", access.detail)
    assert.match(access.detail, /\(dry run\)/)
  })

  test("line 16: automatic intake: off; on, loaded, last tick (ready); not loaded (missing); switched off in Login Items (blocked); its node missing (blocked)", () => {
    const m = mac()
    const auto = (w: World = {}) => row(rowsOf(m, w), "macos.voice-memos-auto")
    assert.deepEqual([auto().status, auto().detail], ["configured", "off on this Mac"])
    autoOn(m)
    fs.writeFileSync(
      m.files.tick,
      JSON.stringify({ last_tick: { instant: "2026-12-04T09:58:00.000Z", outcome: "quiet" } }) + "\n"
    )
    const ready = auto({ loaded: true })
    assert.equal(ready.status, "ready")
    assert.match(ready.detail, /^on here, loaded, last tick \d{4}-\d{2}-\d{2} \d{2}:\d{2} quiet$/)
    const notLoaded = auto({ loaded: false })
    assert.equal(notLoaded.status, "missing")
    assert.match(notLoaded.fix ?? "", /npx dt-voice-memos auto on/)
    const login = auto({ loaded: false, loginItemOff: true })
    assert.equal(login.status, "blocked")
    assert.equal(login.detail, "switched off in System Settings → General → Login Items")
    autoOn(m, { node: path.join(m.sb.dir, "no-node") })
    const node = auto({ loaded: true })
    assert.equal(node.status, "blocked")
    assert.equal(node.detail, "the agent's node is missing")
  })

  test("line 16: auto status agrees with the doctor's row when the agent's node is gone: it names the missing node and the fix", () => {
    const m = mac()
    autoOn(m, { node: path.join(m.sb.dir, "no-node") })
    let text = ""
    const code = autoStatus({
      root: m.ws,
      home: m.sb.home,
      env: m.env,
      out: { write: (s: string) => ((text += s), true) } as unknown as NodeJS.WritableStream,
    })
    assert.equal(code, 0)
    assert.match(text, /^automatic intake: on here, but the agent's node is missing \(.*no-node\)/m, text)
    assert.match(text, /npx dt-voice-memos auto on/, text)
    autoOn(m)
    text = ""
    autoStatus({
      root: m.ws,
      home: m.sb.home,
      env: m.env,
      out: { write: (s: string) => ((text += s), true) } as unknown as NodeJS.WritableStream,
    })
    assert.doesNotMatch(text, /node is missing/, text)
  })

  test("line 16: the intake Mac: none named; this Mac (ready, or unverified while not committed); another Mac; unreadable", () => {
    const m = mac()
    const it = (w: World = {}) => row(rowsOf(m, w), "macos.voice-memos-intake")
    assert.equal(it().status, "configured")
    assert.match(it().detail, /^none named: .*two Macs copying by hand can import one memo twice/)
    intake(m, { mac: thisMac(m), name: "MacBook Pro 1234" })
    assert.equal(it().status, "ready")
    assert.match(it().detail, /^this Mac \(MacBook Pro 1234\) since \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    const dirty = it({ dirty: true })
    assert.equal(dirty.status, "unverified")
    assert.match(dirty.fix ?? "", /commit and push voice-memos-intake\.json/)
    intake(m, "broken")
    assert.equal(it().status, "blocked")
  })

  test("line 16: the spool: empty; n to file with the oldest's age; older than 3 days; held (recopy)", () => {
    const m = mac()
    const sp = () => row(rowsOf(m), "macos.voice-memos-spool")
    assert.deepEqual([sp().status, sp().detail], ["ready", "empty"])
    spoolItem(m, "A1", 20 * 60_000)
    spoolItem(m, "A2", 5 * 60_000)
    assert.deepEqual([sp().status, sp().detail], ["configured", "2 to file, oldest 20 min"])
    spoolItem(m, "A3", 4 * 86_400_000)
    assert.equal(sp().status, "unverified")
    assert.match(sp().fix ?? "", /\/process-new-meetings on this Mac/)
    spoolItem(m, "H1", 60_000, m.files.held)
    assert.equal(sp().status, "unverified")
    assert.match(sp().fix ?? "", /npx dt-voice-memos recopy/)
  })

  test("line 16: reading starts no helper, opens no file under the store, asks nothing, and runs only csrutil, launchctl print and git status", () => {
    const m = mac()
    autoOn(m)
    intake(m, { mac: thisMac(m), name: "MacBook Pro 1234" })
    lastRun(m)
    const marker = path.join(m.sb.dir, "started")
    fs.rmSync(layout(m.sb.home).helperDir, { recursive: true, force: true })
    buildMarkerHelper(layout(m.sb.home).helperDir, marker)
    fs.renameSync(path.join(layout(m.sb.home).helperDir, "voice-memos-helper"), layout(m.sb.home).helper)
    const store = storeFolder(m.sb.home)
    const touched: string[] = []
    const spied = [
      "readFileSync",
      "readdirSync",
      "statSync",
      "lstatSync",
      "openSync",
      "existsSync",
      "accessSync",
    ] as const
    const saved = spied.map(k => (fs as any)[k])
    spied.forEach((k, i) => {
      ;(fs as any)[k] = (p: unknown, ...rest: unknown[]) => {
        if (typeof p === "string") touched.push(path.resolve(p))
        return saved[i](p, ...rest)
      }
    })
    const stdin = process.stdin.listenerCount("data")
    const { run, calls } = stand(m, { loaded: true })
    try {
      inspect(ctxOf(m), { ...optionsOf(m, { loaded: true }), run })
      plan(ctxOf(m), {}, { ...optionsOf(m, { loaded: true }), run })
    } finally {
      spied.forEach((k, i) => ((fs as any)[k] = saved[i]))
    }
    assert.deepEqual(
      touched.filter(p => p === store || p.startsWith(`${store}${path.sep}`)),
      [],
      "the unit opened a file of the store"
    )
    assert.ok(!fs.existsSync(marker), "the unit started the program at the helper's path")
    assert.equal(process.stdin.listenerCount("data"), stdin, "the unit asked something")
    const label = agentLabel(m.key)
    for (const c of calls)
      assert.ok(
        [
          `${CSRUTIL} status`,
          `launchctl print gui/501/${label}`,
          "launchctl print-disabled gui/501",
          `git -C ${m.ws} status --porcelain -- voice-memos-intake.json`,
        ].includes(c.join(" ")),
        c.join(" ")
      )
    assert.ok(
      calls.some(c => c[0] === "git"),
      "the intake row did not ask git"
    )
  })
})

// ── the doctor's halves of lines 3, 4, 21, 24 and 26 ────────────────────────────────────────────────

describe("the doctor's halves", { skip: macOnly }, () => {
  test("line 3: with the intake file naming another Mac, the intake row names the holder", () => {
    const m = mac()
    intake(m, { mac: "0E0E0E0E-0000-4000-8000-0000000000EE", name: "Mac mini 9f2c" })
    const it = row(rowsOf(m), "macos.voice-memos-intake")
    assert.equal(it.status, "configured")
    assert.match(it.detail, /^held by Mac mini 9f2c since /)
  })

  test("line 4: on the old Mac, the agent still on: the auto row is blocked with auto off; its spool is blocked with take over or discard", () => {
    const m = mac()
    autoOn(m)
    intake(m, { mac: "0E0E0E0E-0000-4000-8000-0000000000EE", name: "Mac mini 9f2c" })
    spoolItem(m, "B1", 60_000)
    const rows = rowsOf(m, { loaded: true })
    const auto = row(rows, "macos.voice-memos-auto")
    assert.equal(auto.status, "blocked")
    assert.equal(auto.detail, "on here, but intake is held by Mac mini 9f2c")
    assert.match(auto.fix ?? "", /npx dt-voice-memos auto off/)
    const sp = row(rows, "macos.voice-memos-spool")
    assert.equal(sp.status, "blocked")
    assert.equal(sp.detail, "1 copied while this Mac held intake, held elsewhere now")
    assert.match(sp.fix ?? "", /auto on --take-over.*spool discard/)
  })

  test("line 21: a Mac whose state came from another Mac: the auto row reads blocked, saying why", () => {
    const m = mac()
    autoOn(m)
    const rows = rowsOf(m, { loaded: true }, {}, { hardware: () => (m.hw === HW_A ? HW_B : HW_A) })
    const auto = row(rows, "macos.voice-memos-auto")
    assert.equal(auto.status, "blocked")
    assert.equal(auto.detail, "this Mac's state came from another Mac (a migration or a restore)")
    assert.match(auto.fix ?? "", /auto on --take-over/)
  })

  const spellings: [string | null, string, string][] = [
    [null, "Meetings", "Meetings (default)"],
    ["VOICE_MEMOS_FOLDER=", "Meetings", "Meetings (default)"],
    ["VOICE_MEMOS_FOLDER=   ", "Meetings", "Meetings (default)"],
    ["VOICE_MEMOS_FOLDER=Meetings", "Meetings", "Meetings"],
    ["VOICE_MEMOS_FOLDER=Personal", "Personal", "Personal"],
    ['VOICE_MEMOS_FOLDER="*"', "*", "every folder"],
    ["VOICE_MEMOS_FOLDER='*'", "*", "every folder"],
    ["VOICE_MEMOS_FOLDER=* ", "*", "every folder"],
    ['VOICE_MEMOS_FOLDER=" Meetings "', "Meetings", "Meetings"],
  ]
  for (const [line, folder, said] of spellings)
    test(`line 24: ${JSON.stringify(line ?? "unset")}: the folder row reads ${said}, with the count of the last read of that folder`, () => {
      const m = mac()
      setEnv(m, `${line ?? ""}\n`)
      lastRun(m, { folder, folder_memos: 5 })
      const f = row(rowsOf(m), "macos.voice-memos-folder")
      assert.equal(f.status, "configured")
      assert.equal(f.detail, `${said}, 5 live memos`)
    })

  test("line 24: a folder named * in the store is said as a line on the folder row", () => {
    const m = mac()
    setEnv(m, 'VOICE_MEMOS_FOLDER="*"\n')
    lastRun(m, { folder: "*", folder_memos: 7, star_folder: true })
    assert.equal(row(rowsOf(m), "macos.voice-memos-folder").detail, `every folder, 7 live memos; ${STAR_FOLDER_LINE}`)
  })

  test("line 24: a folder named * is said on the folder row of a no-folder run too", () => {
    const m = mac()
    setEnv(m, "VOICE_MEMOS_FOLDER=Nowhere\n")
    lastRun(m, { folder: "Nowhere", outcome: "no-folder", star_folder: true })
    const f = row(rowsOf(m), "macos.voice-memos-folder")
    assert.equal(f.status, "blocked")
    assert.ok(f.detail.endsWith(`; ${STAR_FOLDER_LINE}`), f.detail)
  })

  test("line 26: the agent reads Meetings, .env says *: the auto row is blocked with auto on as the fix; agreeing again, it is ready", () => {
    const m = mac()
    autoOn(m, { folder: "Meetings" })
    setEnv(m, 'VOICE_MEMOS_FOLDER="*"\n')
    const auto = row(rowsOf(m, { loaded: true }), "macos.voice-memos-auto")
    assert.equal(auto.status, "blocked")
    assert.equal(auto.detail, "the agent reads Meetings, .env says every folder")
    assert.match(auto.fix ?? "", /npx dt-voice-memos auto on, to change it/)
    autoOn(m, { folder: "*" })
    assert.equal(row(rowsOf(m, { loaded: true }), "macos.voice-memos-auto").status, "ready")
  })

  test("line 16: the agent leaves out Personal, .env says Private (line 8): the auto row is blocked with auto on as the fix; agreeing again, it is ready", () => {
    const m = mac()
    autoOn(m, { marker: "Personal" })
    setEnv(m, "VOICE_MEMOS_PERSONAL_MARKER=Private\n")
    const auto = row(rowsOf(m, { loaded: true }), "macos.voice-memos-auto")
    assert.equal(auto.status, "blocked")
    assert.equal(auto.detail, 'the agent leaves out titles starting with "Personal", .env says "Private"')
    assert.match(auto.fix ?? "", /npx dt-voice-memos auto on, to change it/)
    // the process's own variable wins over .env, as it does for the step
    const own = rowsOf(m, { loaded: true }, { VOICE_MEMOS_PERSONAL_MARKER: "Personal" })
    assert.equal(row(own, "macos.voice-memos-auto").status, "ready")
    autoOn(m, { marker: "Private" })
    assert.equal(row(rowsOf(m, { loaded: true }), "macos.voice-memos-auto").status, "ready")
  })
})

// ── through the engine, on a packed install ─────────────────────────────────────────────────────────

describe("through the engine, on a packed install", () => {
  test("the package ships the unit: an extension entry, SETUP.md, and no file for a background job", () => {
    const pkg = pkgOf("connectors-macos")
    assert.equal(pkg.dreamteamer.extension, "./dist/lib/activate.js")
    const files = packedFiles("connectors-macos")
    for (const f of ["dist/lib/activate.js", "dist/lib/voiceMemosSetup.js", "SETUP.md"])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
    assert.deepEqual(
      files.filter(f => /\.plist$/i.test(f)),
      []
    )
  })

  const installed = () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const compiled = dt(root, ["compile"])
    assert.equal(compiled.status, 0, `${compiled.stdout}\n${compiled.stderr}`)
    return root
  }
  const tracked = (root: string) => execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })
  const section = (doctor: string) => {
    const lines = doctor.split("\n")
    const start = lines.findIndex(l => l.startsWith(`${UNIT_ID} — `))
    assert.ok(start >= 0, `dt doctor prints no ${UNIT_ID} capability:\n${doctor}`)
    const rest = lines.slice(start + 1)
    const end = rest.findIndex(l => !l.startsWith("  "))
    return [lines[start], ...(end < 0 ? rest : rest.slice(0, end))]
  }

  test(
    "line 16: line 25: a fresh install: dt doctor names the helper missing with setup and automatic intake off on this Mac; dt status one line; dt setup changes nothing",
    { skip: macOnly },
    () => {
      const root = installed()
      const sb = sandbox()
      const env = sandboxed({ ...sb.env })
      const was = tracked(root)
      const doctor = dt(root, ["doctor"], env)
      assert.equal(doctor.status, 0, doctor.stderr)
      const text = section(doctor.stdout).join("\n")
      assert.match(text, /✔ platform/)
      assert.match(text, /helper {2}not placed on this Mac/)
      assert.match(text, /npx dt-voice-memos setup/)
      assert.match(text, /automatic intake {2}off on this Mac/)
      assert.match(text, /Voice Memos folder {2}Meetings \(default\) \(not read yet\)/)
      assert.doesNotMatch(text, /helper hardening/)
      const status = dt(root, ["status"], env)
      assert.equal(status.status, 0, status.stderr)
      const line = status.stdout.split("\n").filter(l => l.includes(UNIT_ID))
      assert.equal(line.length, 1, status.stdout)
      assert.match(line[0], /npx dt-voice-memos setup/)
      const setup = dt(root, ["setup", UNIT_ID, "--no-input"], env)
      assert.notEqual(setup.status, null, setup.stderr)
      assert.ok(!fs.existsSync(layout(sb.home).c), "a read-only verb wrote under C")
      assert.equal(tracked(root), was, "dt setup changed the workspace")
    }
  )

  test(
    "line 16: the package's helper placed and a read by it on record: every row is fine, and dt status reads ready with the read's instant",
    { skip: macOnly },
    () => {
      const root = installed()
      const m = mac()
      fs.rmSync(layout(m.sb.home).c, { recursive: true, force: true })
      const pinned = placeShipped(m.sb.home)
      const at = "2026-12-04T08:15:00.000Z"
      const env = sandboxed({ ...m.env })
      const wf = workspaceFiles(workspaceKey(root), m.sb.home)
      fs.mkdirSync(wf.dir, { recursive: true })
      fs.writeFileSync(
        wf.lastRun,
        JSON.stringify({
          instant: at,
          role: "step",
          outcome: "ok",
          folder: "Meetings",
          dry_run: true,
          counts: {
            copied: 0,
            already: 0,
            personal: 0,
            unsettled: 0,
            absent: 0,
            disagreed: 0,
            before_intake: 4,
            in_spool: 0,
          },
          folder_memos: 4,
          helper_sha256: pinned,
        }) + "\n"
      )
      const before = sha256(layout(m.sb.home).helper)
      const doctor = dt(root, ["doctor"], env)
      const rows = section(doctor.stdout)
      const text = rows.join("\n")
      assert.equal(sha256(layout(m.sb.home).helper), before, "the doctor touched the helper")
      assert.match(text, new RegExp(`helper {2}helper 1, sha256 ${pinned}, equals the package's`))
      assert.match(text, /Voice Memos folder {2}Meetings \(default\), 4 live memos/)
      assert.match(text, /Voice Memos access {2}last read \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(dry run\)/)
      if (systemProtection(spawnRun()).state !== "on") {
        assert.doesNotMatch(rows[0], /READY/, "the unit reads ready where macOS does not enforce the hardening")
        return
      }
      assert.match(rows[0], /READY/, text)
      const line = dt(root, ["status"], env)
        .stdout.split("\n")
        .filter(l => l.includes(UNIT_ID))
      assert.equal(line.length, 1)
      assert.match(line[0] ?? "", new RegExp(`macos-voice-memos\\s+ready · verified ${at}`))
    }
  )

  test(
    "off a Mac: one configured row, the unit reads ready with no next command, and dt doctor --strict exits as it does without the connector",
    { skip: !offMac && "runs on Linux CI" },
    () => {
      const root = installed()
      const sb = sandbox()
      const env = sandboxed({ ...sb.env })
      const doctor = dt(root, ["doctor"], env)
      assert.equal(doctor.status, 0, doctor.stderr)
      const rows = section(doctor.stdout)
      assert.match(rows[0], /READY/)
      // beside the platform row, only the module's env items, each reading not needed here (they are macOS only)
      assert.match(rows[1], /✔ platform {2}not a Mac, nothing to set up here/)
      for (const r of rows.slice(2)) assert.match(r, /not needed here/, rows.join("\n"))
      const line = dt(root, ["status"], env)
        .stdout.split("\n")
        .filter(l => l.includes(UNIT_ID))
      assert.equal(line.length, 1)
      assert.match(line[0], /macos-voice-memos\s+ready\s*$/)
      const without = virginWorkspace()
      installPacked(without, [...closure("recordings")])
      assert.equal(dt(without, ["compile"]).status, 0)
      assert.equal(dt(root, ["doctor", "--strict"], env).status, dt(without, ["doctor", "--strict"], env).status)
    }
  )
})
