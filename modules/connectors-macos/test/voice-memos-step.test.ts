// CONNECTORS-MACOS: the step, `dt run @dreamteamer/connectors-macos voice-memos-step`, which /fetch-voice-memos
// runs before the meeting pipeline imports the inbox. Release 2 (cr-modules-020 Task 3) moved it onto the copy
// engine; this is Release 1's file, ported (the plan's Task 5 table: "ported in Task 3; tests of the every-folder
// default and `--folder` replaced"). What the intake file, filing and the folder claim add is test/intake.test.ts.
//
// Measured here: its two skips (not a Mac, no helper placed) print one line, exit 0 and write nothing; a placed
// helper that is not the pinned one is refused with exit 4 and never started; only `--dry-run` and `--since` pass
// (`--folder` is gone); the folder is VOICE_MEMOS_FOLDER, default Meetings, from the process then the workspace's
// .env; a copy and a second run that copies nothing, through the stand-in launcher and once through real launchd
// with a test label; a refused read is exit 3 naming the grant; the note holds counts and never a title. Release
// 1's reader of its own helper (lib/helper.ts), which the doctor still reads until Task 6, keeps its tests.
// Everything runs on a temporary home (test/helpers.ts).
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  landed,
  buildControlHelper,
  buildLogicVariant,
  syntheticStore,
  storeOf,
  cOf,
  census,
  workspaceIn,
  sha256,
  launchdReachable,
  loadedJobs,
  FOLDERS,
  type Sandbox,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import { plan, parseArgs, exitFor, main } from "../bin/voice-memos-step.ts"
import { folderSetting } from "../lib/folderSetting.ts"
import { helperState, readLastRun, writeLastRun, lastRunFile } from "../lib/helper.ts"
import { launchdLauncher } from "../lib/voiceMemos/launcher.ts"
import { layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"
import {
  virginWorkspace,
  installPacked,
  closure,
  run,
  packedFiles,
  pkgOf,
  cleanup,
} from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)
const STEP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "voice-memos-step.ts")
const offMac = process.platform !== "darwin"
const TITLES = /northwind weekly|New Recording|harbor|icloud|dentist|personal call|lookalike/i

/** The step's script, as `dt run` starts it: this node, the workspace as the working folder. */
const step = (sb: Sandbox, args: string[] = [], extra: Record<string, string> = {}, cwd = sb.dir) =>
  spawnSync(process.execPath, [STEP, ...args], {
    env: sandboxed({ ...sb.env, ...extra }),
    cwd,
    encoding: "utf8",
    timeout: 180_000,
  })
const lines = (text: string) => text.split("\n").filter(Boolean)
const sink = () => {
  let text = ""
  return { write: (chunk: unknown) => ((text += String(chunk)), true), text: () => text }
}
/** A file where the placed helper goes; pinned to its own sha256 unless told otherwise. Never started by a test. */
function placeHelper(home: string, text = "a stand-in for the placed helper\n"): { file: string; pinned: string } {
  const file = layout(home).helper
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode: 0o755 })
  return { file, pinned: sha256(file) }
}
const noLauncher = (async () => assert.fail("no helper may be started here")) as any

/** The step in this process, the logic variant behind the stand-in launcher (or the launcher given). */
async function stepIn(
  sb: Sandbox,
  argv: string[] = [],
  {
    env = {},
    cwd,
    launcher,
    pinned,
  }: { env?: Record<string, string>; cwd?: string; launcher?: any; pinned?: string | null } = {}
) {
  const environment = sandboxed({ ...sb.env, ...env })
  const l = launcher ?? directLauncher({ program: buildLogicVariant(), home: sb.home, env: environment })
  const out = sink()
  const err = sink()
  const code = await main({
    argv,
    platform: "darwin",
    env: environment,
    home: sb.home,
    cwd: cwd ?? workspaceIn(sb),
    out,
    err,
    launcher: l,
    pinned: pinned === undefined ? placeHelper(sb.home).pinned : pinned,
  })
  return { code, out: out.text(), err: err.text(), calls: l.calls ?? [] }
}

describe("where the step runs", () => {
  test("not a Mac: skipped, and nothing is looked at", () => {
    for (const platform of ["linux", "win32"]) {
      const p = plan({ platform, home: "/nowhere/that/exists", pinned: null })
      assert.deepEqual([p.run, p.skipped, p.refused, p.helper], [false, true, false, null])
      assert.match(p.reason ?? "", /not a Mac/)
    }
  })

  test("a Mac with no helper placed: skipped, with the setup pointer and the helper's path", () => {
    const sb = sandbox()
    const p = plan({ platform: "darwin", home: sb.home, pinned: "a".repeat(64) })
    assert.deepEqual([p.run, p.skipped, p.refused], [false, true, false])
    assert.match(p.reason ?? "", /not placed/)
    assert.match(p.reason ?? "", /npx dt-voice-memos setup/)
    assert.equal(p.helper, layout(sb.home).helper)
    assert.ok((p.reason ?? "").includes(layout(sb.home).helper))
  })

  test("a placed helper that is not the pinned one: refused, never skipped, with setup as a person's fix", () => {
    const sb = sandbox()
    placeHelper(sb.home)
    for (const pinned of ["b".repeat(64), null]) {
      const p = plan({ platform: "darwin", home: sb.home, pinned })
      assert.deepEqual([p.run, p.skipped, p.refused], [false, false, true])
      assert.match(p.fix ?? "", /npx dt-voice-memos setup/)
      assert.match(p.fix ?? "", /a person/)
    }
  })

  test("the pinned helper placed: the step runs, and names the helper it starts", () => {
    const sb = sandbox()
    const { file, pinned } = placeHelper(sb.home)
    const p = plan({ platform: "darwin", home: sb.home, pinned })
    assert.deepEqual([p.run, p.skipped, p.refused, p.reason, p.fix], [true, false, false, null, null])
    assert.equal(p.helper, file)
  })

  test("the exit codes: 0 ok or busy, 3 refused or failed, 4 the helper, 5 the folder, 6 held by another workspace", () => {
    assert.deepEqual(
      (
        [
          "ok",
          "busy",
          "refused",
          "failed",
          "no-helper",
          "helper-differs",
          "no-folder",
          "bad-folder",
          "folder-held",
        ] as const
      ).map(exitFor),
      [0, 0, 3, 3, 4, 4, 5, 5, 6]
    )
  })
})

describe("the step's own arguments", () => {
  test("--dry-run and --since pass", () => {
    assert.deepEqual(parseArgs([]), { dryRun: false, since: null })
    assert.deepEqual(parseArgs(["--dry-run"]), { dryRun: true, since: null })
    assert.deepEqual(parseArgs(["--since", "2026-11-17", "--dry-run"]), { dryRun: true, since: "2026-11-17" })
  })
  test("anything else is refused: --folder (gone in 0.4.0), an unknown flag, the tool's verbs, a flag without its value, a date that is not one", () => {
    for (const argv of [
      ["--folder", "Meetings"],
      ["--verbose"],
      ["harden"],
      ["harden", "--resign"],
      ["auto", "on"],
      ["--since"],
      ["--since", "--dry-run"],
      ["--since", "yesterday"],
      ["--since", "2026-11-17; rm -rf /"],
      ["Meetings"],
    ])
      assert.throws(() => parseArgs(argv), /unknown argument|needs a value|YYYY-MM-DD/, argv.join(" "))
    assert.throws(() => parseArgs(["--folder", "Meetings"]), /VOICE_MEMOS_FOLDER/)
  })
})

describe("which Voice Memos folder", () => {
  test("the process's variable first, then the workspace's .env, then none (the engine then takes Meetings)", () => {
    const sb = sandbox()
    assert.equal(folderSetting({ env: {}, root: sb.dir }), null)
    fs.writeFileSync(path.join(sb.dir, ".env"), 'INBOX_FOLDERS="/inbox"\nVOICE_MEMOS_FOLDER=Meetings Northwind\n')
    assert.equal(folderSetting({ env: {}, root: sb.dir }), "Meetings Northwind")
    assert.equal(folderSetting({ env: { VOICE_MEMOS_FOLDER: "Meetings x" }, root: sb.dir }), "Meetings x")
    assert.equal(folderSetting({ env: { VOICE_MEMOS_FOLDER: "  " }, root: sb.dir }), "Meetings Northwind")
  })
  test("a name in quotes loses them; a quote inside a name stays", () => {
    const sb = sandbox()
    const read = (line: string) => {
      fs.writeFileSync(path.join(sb.dir, ".env"), `${line}\n`)
      return folderSetting({ env: {}, root: sb.dir })
    }
    assert.equal(read('VOICE_MEMOS_FOLDER="Meetings Team"'), "Meetings Team")
    assert.equal(read("VOICE_MEMOS_FOLDER='Meetings Team'"), "Meetings Team")
    assert.equal(read("VOICE_MEMOS_FOLDER=Meetings Dana's"), "Meetings Dana's")
    assert.equal(read('VOICE_MEMOS_FOLDER="Meetings Dana\'s"'), "Meetings Dana's")
    assert.equal(read("VOICE_MEMOS_FOLDER="), null)
    assert.equal(read("# VOICE_MEMOS_FOLDER=Meetings"), null)
    assert.equal(read("OTHER_VOICE_MEMOS_FOLDER=Meetings"), null)
  })
})

describe("off a Mac, through an injected platform", () => {
  test("one skipped line, exit 0, nothing written, and nothing started", async () => {
    const sb = sandbox()
    const out = sink()
    const err = sink()
    const code = await main({
      argv: ["--dry-run"],
      platform: "linux",
      env: sandboxed(sb.env),
      home: sb.home,
      cwd: sb.dir,
      out,
      err,
      launcher: noLauncher,
      pinned: null,
    })
    assert.equal(code, 0)
    assert.deepEqual(lines(out.text()).length, 1, out.text())
    assert.match(out.text(), /^voice memos: skipped — not a Mac/)
    assert.equal(err.text(), "")
    assert.ok(!fs.existsSync(cOf(sb.home)), "a skip wrote under C")
    assert.deepEqual(landed(sb), [])
  })
  test("a usage error is one all the same: exit 2 before anything is looked at", async () => {
    const sb = sandbox()
    const err = sink()
    const code = await main({
      argv: ["--everything"],
      platform: "linux",
      env: sandboxed(sb.env),
      home: sb.home,
      cwd: sb.dir,
      out: sink(),
      err,
      launcher: noLauncher,
    })
    assert.equal(code, 2)
    assert.match(err.text(), /unknown argument: --everything/)
    assert.ok(!fs.existsSync(cOf(sb.home)))
  })
})

test(
  "off a Mac, for real: the script prints its one skipped line and exits 0",
  { skip: !offMac && "runs on Linux CI" },
  () => {
    const sb = sandbox()
    const r = step(sb, ["--dry-run"])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(lines(r.stdout).length, 1, r.stdout)
    assert.match(r.stdout, /^voice memos: skipped — not a Mac/)
    assert.ok(!fs.existsSync(cOf(sb.home)))
  }
)

describe("the script on a Mac", { skip: macOnly }, () => {
  test("no helper placed: one skipped line with the setup pointer, exit 0, nothing under C, and none is built", () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    workspaceIn(sb)
    for (const args of [[], ["--dry-run"]]) {
      const r = step(sb, args, {}, path.join(sb.dir, "ws"))
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(lines(r.stdout).length, 1, r.stdout)
      assert.match(r.stdout, /^voice memos: skipped — /)
      assert.match(r.stdout, /npx dt-voice-memos setup/)
      assert.deepEqual(census(cOf(sb.home)), [], "a skip wrote under C")
      assert.ok(!fs.existsSync(sb.helperDir), "a skip built a helper")
      assert.deepEqual(landed(sb), [])
    }
  })

  test("a placed helper that is not the pinned one: refused, exit 4, a note without a title, and it is never started", () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const marker = path.join(sb.dir, "started")
    const { file } = placeHelper(sb.home, `#!/bin/sh\ntouch "${marker}"\n`)
    const was = sha256(file)
    for (const args of [["--dry-run"], []]) {
      const r = step(sb, args, {}, ws)
      assert.equal(r.status, 4, `${r.stdout}\n${r.stderr}`)
      assert.match(r.stdout, /^voice memos: refused — /)
      assert.match(r.stdout, /not the one this package pins/)
      assert.match(r.stdout, /npx dt-voice-memos setup/)
      assert.deepEqual(lines(r.stdout).length, 1, r.stdout)
      const note = JSON.parse(fs.readFileSync(workspaceFiles(workspaceKey(ws), sb.home).lastRun, "utf8"))
      assert.deepEqual([note.outcome, note.exit], ["helper-differs", 4])
      assert.ok(!fs.existsSync(marker), "the refused helper was started")
      assert.equal(sha256(file), was)
      assert.deepEqual(landed(sb), [])
    }
  })

  test("an unknown flag is a usage error: exit 2, and nothing runs", () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    placeHelper(sb.home)
    for (const args of [["--all"], ["--folder", "Meetings"], ["harden", "--resign"], ["--since", "tomorrow"]]) {
      const r = step(sb, args)
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}\n${r.stderr}`)
      assert.match(r.stderr, /^voice-memos-step: /)
      assert.equal(r.stdout, "")
      assert.deepEqual(landed(sb), [])
    }
  })

  test("with the pinned helper it copies and files: the counts, a note, and a second run that copies nothing", async () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    const dry = await stepIn(sb, ["--dry-run"], { cwd: ws })
    assert.equal(dry.code, 0, dry.out + dry.err)
    // the first run of a workspace here takes the folder's settled memos as its baseline (9.4): nothing to copy
    assert.match(dry.out, /^voice memos \(dry run\): 0 to copy, 0 to file, /m)
    assert.match(dry.out, /3 in Meetings from before intake started here/)
    assert.deepEqual(landed(sb), [])
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "") // a baseline taken before these memos were recorded
    const r = await stepIn(sb, [], { cwd: ws })
    assert.equal(r.code, 0, r.out + r.err)
    assert.match(
      r.out,
      /^voice memos: 3 filed into the inbox, 3 still being recorded or not synced, 2 personal left out, 0 held · folder: Meetings · automatic intake: off here$/m
    )
    assert.equal(landed(sb).length, 3)
    const note = JSON.parse(fs.readFileSync(files.lastRun, "utf8"))
    assert.deepEqual([note.outcome, note.exit, note.role, note.folder], ["ok", 0, "step", "Meetings"])
    assert.deepEqual([note.counts.copied, note.filing.filed], [3, 3])
    assert.ok(Math.abs(Date.parse(note.instant) - Date.now()) < 120_000, `instant: ${note.instant}`)
    // no memo's title in what the step printed, or in any file under C
    assert.doesNotMatch(dry.out + dry.err + r.out + r.err, TITLES)
    for (const f of census(cOf(sb.home)).filter(f => !f.endsWith("/")))
      assert.doesNotMatch(fs.readFileSync(path.join(cOf(sb.home), f), "latin1"), TITLES, f)
    const again = await stepIn(sb, [], { cwd: ws })
    assert.equal(again.code, 0, again.out + again.err)
    assert.match(again.out, /^voice memos: 0 filed into the inbox, /m)
    assert.equal(JSON.parse(fs.readFileSync(files.lastRun, "utf8")).counts.already, 3)
    assert.equal(landed(sb).length, 3)
    assert.doesNotMatch(
      dry.out + r.out + again.out,
      /every Voice Memos folder/,
      "Release 1's every-folder default is gone"
    )
  })

  test("VOICE_MEMOS_FOLDER: Meetings by default; the process's variable, then the workspace's .env; a name the helper refuses is refused", async () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const dflt = await stepIn(sb, ["--dry-run"], { cwd: ws })
    assert.equal(dflt.code, 0, dflt.err)
    assert.match(dflt.out, /3 to copy/)
    assert.ok(dflt.calls.every((c: any) => c.args.join(" ").includes("--folder Meetings")))
    // a second workspace per folder: the claim is made by a copy, not by a dry run, so another workspace may look
    const other = workspaceIn(sb, "northwind-ws")
    const own = await stepIn(sb, ["--dry-run"], { cwd: other, env: { VOICE_MEMOS_FOLDER: "Meetings Northwind" } })
    assert.equal(own.code, 0, own.err)
    assert.match(own.out, /1 in Meetings Northwind from before intake/)
    fs.writeFileSync(path.join(other, ".env"), "VOICE_MEMOS_FOLDER=Meetings Northwind\n")
    const fromFile = await stepIn(sb, ["--dry-run"], { cwd: other })
    assert.equal(fromFile.code, 0, fromFile.err)
    assert.match(fromFile.out, /1 in Meetings Northwind from before intake/)
    // amendment A: no prefix rule; a name with a control character is what the helper refuses
    const refused = await stepIn(sb, ["--dry-run"], { cwd: ws, env: { VOICE_MEMOS_FOLDER: "Meet\u0007ings" } })
    assert.equal(refused.code, 5)
    assert.equal(refused.calls.length, 0)
  })

  test("a folder name with a quote reaches the helper whole", async () => {
    const sb = sandbox()
    const folder = "Meetings Dana's réunions & calls"
    syntheticStore(sb.home, [{ id: "Q-ONE", folder: 5, title: "quoted folder memo" }], { ...FOLDERS, 5: folder })
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const r = await stepIn(sb, ["--dry-run"], { cwd: ws, env: { VOICE_MEMOS_FOLDER: folder } })
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /1 to copy/)
  })

  test("through launchd and the helper: copied and filed once, then nothing; no test job is left loaded", async () => {
    assert.ok(launchdReachable(), "the user's launchd domain cannot be reached here")
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const key = workspaceKey(ws)
    const files = workspaceFiles(key, sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const prefix = `dev.dreamteamer.test.voice-memos-step.${process.pid}.`
    const launcher = launchdLauncher({
      home: sb.home,
      key,
      program: buildLogicVariant(),
      extraArgs: ["--test-home", sb.home],
      labelPrefix: prefix,
    })
    const r = await stepIn(sb, [], { cwd: ws, launcher })
    assert.equal(r.code, 0, r.out + r.err)
    assert.match(r.out, /^voice memos: 3 filed into the inbox, /m)
    assert.equal(landed(sb).length, 3)
    const again = await stepIn(sb, [], { cwd: ws, launcher })
    assert.equal(again.code, 0, again.out + again.err)
    assert.match(again.out, /^voice memos: 0 filed into the inbox, /m)
    assert.equal(landed(sb).length, 3)
    assert.deepEqual(loadedJobs(prefix), [])
  })

  test("a helper whose read is refused: exit 3, the grant named, a note that says so, and the spool still filed", async () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const db = path.join(storeOf(sb.home), "CloudRecordings.db")
    fs.chmodSync(db, 0o000)
    try {
      const r = await stepIn(sb, [], { cwd: ws })
      assert.equal(r.code, 3, `${r.out}\n${r.err}`)
      assert.match(r.err, /voice memos: the helper did not read the store/)
      assert.match(r.err, /Full Disk Access/)
      assert.ok(r.err.includes(layout(sb.home).helper))
      const note = JSON.parse(fs.readFileSync(files.lastRun, "utf8"))
      assert.deepEqual([note.outcome, note.exit], ["refused", 3])
      assert.match(r.out, /^voice memos: 0 filed into the inbox, /m)
    } finally {
      fs.chmodSync(db, 0o644)
    }
  })
})

// ── Release 1's reader of its own helper and its note (lib/helper.ts): the doctor reads them until Task 6 ──

describe("the helper's state, as the step and the doctor read it", () => {
  const signed = (flags: string | null, entitlements = "", ok = true) => {
    const calls: string[][] = []
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args])
      if (args[0] === "-dv")
        return flags == null
          ? { status: 1, stdout: "", stderr: "code object is not signed at all\n" }
          : {
              status: 0,
              stdout: "",
              stderr: `Executable=/x\nCodeDirectory v=20500 size=348 flags=0x10002(${flags}) hashes=4+2\n`,
            }
      return { status: ok ? 0 : 1, stdout: entitlements, stderr: "" }
    }
    return { run, calls }
  }
  const file = () => {
    const sb = sandbox()
    const f = path.join(sb.dir, "voice-memos-helper")
    fs.writeFileSync(f, "not a real program", { mode: 0o755 })
    return f
  }

  test("hardened is the runtime flag AND no entitlements, and only codesign is run", () => {
    const { run, calls } = signed("adhoc,runtime")
    const f = file()
    const s = helperState(f, run)
    assert.equal(s.hardened, true)
    assert.equal(s.flags, "adhoc,runtime")
    assert.equal(s.entitlements, false)
    assert.equal(s.present && s.executable, true)
    assert.equal(s.sha256, sha256(f))
    assert.deepEqual(calls, [
      ["codesign", "-dv", "--verbose=2", f],
      ["codesign", "-d", "--entitlements", "-", f],
    ])
  })
  test("the runtime flag with an entitlement, a signature without the flag, and no signature are all not hardened", () => {
    const entitled = helperState(
      file(),
      signed("adhoc,runtime", "[Dict]\n\t[Key] com.apple.security.cs.allow-dyld-environment-variables\n").run
    )
    assert.deepEqual([entitled.hardened, entitled.entitlements, entitled.flags], [false, true, "adhoc,runtime"])
    assert.equal(helperState(file(), signed("adhoc,linker-signed").run).hardened, false)
    assert.equal(
      helperState(file(), signed("adhoc,runtime-like").run).hardened,
      false,
      "a flag that only contains the word"
    )
    assert.deepEqual(helperState(file(), signed(null).run).flags, null)
    assert.equal(helperState(file(), signed(null).run).hardened, false)
    assert.equal(
      helperState(file(), signed("adhoc,runtime", "", false).run).hardened,
      false,
      "entitlements that could not be read"
    )
  })
  test("no file: nothing is run; a file without its execute bit is there and not executable", () => {
    const { run, calls } = signed("adhoc,runtime")
    const gone = helperState(path.join(sandbox().dir, "voice-memos-helper"), run)
    assert.deepEqual(gone, {
      present: false,
      executable: false,
      flags: null,
      entitlements: false,
      hardened: false,
      sha256: null,
      built: null,
    })
    assert.deepEqual(calls, [])
    const f = file()
    fs.chmodSync(f, 0o644)
    const s = helperState(f, run)
    assert.deepEqual([s.present, s.executable, s.hardened], [true, false, true])
  })
})

describe("the last-run note", () => {
  test("is written whole, under the home's state folder, and read back", () => {
    const sb = sandbox()
    const record = {
      at: "2026-11-30T08:00:00.000Z",
      dry_run: true,
      exit: 0,
      outcome: "ok" as const,
      helper_sha256: "b".repeat(64),
      summary:
        "voice memos since 2026-11-28: 0 to copy, 2 already copied, 0 not downloaded — into /inbox/meeting-recordings",
      reason: null,
    }
    assert.equal(writeLastRun(sb.home, record), sb.lastRun)
    assert.equal(lastRunFile(sb.home), sb.lastRun)
    assert.deepEqual(readLastRun(sb.home), record)
    assert.deepEqual(fs.readdirSync(path.dirname(sb.lastRun)), ["voice-memos-last-run.json"], "a .part file was left")
  })
  test("a missing, empty or corrupt note reads as no note; an older note without a checksum reads with none", () => {
    const sb = sandbox()
    assert.equal(readLastRun(sb.home), null)
    fs.mkdirSync(path.dirname(sb.lastRun), { recursive: true })
    for (const text of [
      "",
      "{",
      "null",
      "[]",
      '"ok"',
      '{"at":"not a date","outcome":"ok"}',
      '{"at":"2026-11-30T08:00:00Z","outcome":"wonderful"}',
    ]) {
      fs.writeFileSync(sb.lastRun, text)
      assert.equal(readLastRun(sb.home), null, JSON.stringify(text))
    }
    fs.writeFileSync(
      sb.lastRun,
      JSON.stringify({
        at: "2026-11-30T08:00:00.000Z",
        dry_run: false,
        exit: 0,
        outcome: "ok",
        summary: null,
        reason: null,
      })
    )
    assert.deepEqual(readLastRun(sb.home), {
      at: "2026-11-30T08:00:00.000Z",
      dry_run: false,
      exit: 0,
      outcome: "ok",
      helper_sha256: null,
      summary: null,
      reason: null,
    })
  })
  test("free text in a note is never handed on: only a real counts line, and one line of reason", () => {
    const sb = sandbox()
    fs.mkdirSync(path.dirname(sb.lastRun), { recursive: true })
    fs.writeFileSync(
      sb.lastRun,
      JSON.stringify({
        at: "2026-11-30T08:00:00.000Z",
        dry_run: false,
        exit: 3,
        outcome: "grant",
        helper_sha256: 42,
        summary: "priya raman intro call",
        reason: "line one\nline two",
      })
    )
    const read = readLastRun(sb.home)
    assert.equal(read?.summary, null)
    assert.equal(read?.reason, null)
    assert.equal(read?.helper_sha256, null)
  })
})

describe("Release 1's helper on disk, as the doctor still reads it", { skip: macOnly }, () => {
  test("helperState reads a real helper: there, executable, its flags and checksum, and not hardened when built the 0.1.1 way", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const s = helperState(sb.helper)
    assert.deepEqual(
      { ...s, built: null },
      {
        present: true,
        executable: true,
        flags: "adhoc,linker-signed",
        entitlements: false,
        hardened: false,
        sha256: sha256(sb.helper),
        built: null,
      }
    )
    assert.ok(s.built instanceof Date)
  })
})

describe("the package ships the step, built", () => {
  test("the manifest names the build for the tool and the step, and carries no install script", () => {
    const pkg = pkgOf("connectors-macos")
    assert.deepEqual(pkg.bin, { "dt-voice-memos": "dist/bin/dt-voice-memos.js" })
    assert.deepEqual(pkg.dreamteamer.scripts, { "voice-memos-step": "dist/bin/voice-memos-step.js" })
    // Release 2 (cr-modules-020 Task 1) ships the frozen helper's folder too, but not the slices it is assembled from
    assert.deepEqual(pkg.files, [
      "README.md",
      "SETUP.md",
      "dist",
      "helper",
      "!helper/slices",
      "!helper/assemble.ts",
      "commands",
      "env-items",
      "skills",
    ])
    assert.deepEqual(Object.keys(pkg.scripts), ["prepack"])
    for (const hook of ["preinstall", "install", "postinstall", "prepare"]) assert.ok(!(hook in pkg.scripts), hook)
    const files = packedFiles("connectors-macos")
    for (const f of [
      "dist/bin/voice-memos-step.js",
      "dist/lib/voiceMemos/engine.js",
      "dist/lib/voiceMemos/filing.js",
      "dist/lib/voiceMemos/intake.js",
      "helper/helper.lock.json",
      "env-items/VOICE_MEMOS_PERSONAL_MARKER.item.yaml",
    ])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
    assert.ok(!files.some(f => f.startsWith("bin/")), "the source folder ships beside its build")
  })

  test("dt run starts it from an installed package: the skip where no helper is placed, the refusal of one that is not pinned", t => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const sb = sandbox()
    const stepOf = (args: string[], extra: Record<string, string> = {}) =>
      run(
        root,
        ["run", "@dreamteamer/connectors-macos", "voice-memos-step", ...args],
        sandboxed({ ...sb.env, ...extra })
      )
    const skipped = stepOf(["--dry-run"])
    assert.equal(skipped.status, 0, `${skipped.stdout}\n${skipped.stderr}`)
    assert.match(skipped.stdout, offMac ? /^voice memos: skipped — not a Mac/ : /^voice memos: skipped — /)
    if (macOnly) return t.diagnostic(`the refusal half: ${macOnly}`)
    syntheticStore(sb.home)
    const marker = path.join(sb.dir, "started")
    placeHelper(sb.home, `#!/bin/sh\ntouch "${marker}"\n`)
    const refused = stepOf(["--dry-run"])
    assert.equal(refused.status, 4, `${refused.stdout}\n${refused.stderr}`)
    assert.match(refused.stdout, /^voice memos: refused — .*not the one this package pins/)
    assert.ok(!fs.existsSync(marker), "the installed step started a helper that is not pinned")
  })
})
