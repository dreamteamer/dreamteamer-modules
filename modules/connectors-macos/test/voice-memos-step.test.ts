// CONNECTORS-MACOS: the step, `dt run @dreamteamer/connectors-macos voice-memos-step`, which /fetch-voice-memos
// runs before the meeting pipeline imports the inbox.
//
// It runs the copy only where a usable helper is already there, and leaves one note for the doctor. Measured:
// its two skips (not a Mac, no helper) print one line, exit 0 and write nothing; a helper that is there and
// cannot be used is a refused run with a note and exit 4, and is never started; only the tool's three flags
// pass; the tool's exit code comes back; the note holds the counts line and the helper's own error line and
// never a memo's title; VOICE_MEMOS_FOLDER narrows the copy to one folder. Everything runs on a temporary home
// (test/helpers.ts); the off-Mac behaviour is measured here through an injected platform, and for real on Linux.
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
  fixtureStore,
  landed,
  buildControlHelper,
  buildHardenedHelper,
  buildMarkerHelper,
  sha256,
  launchdReachable,
  NO_LAUNCHD,
  type Sandbox,
} from "./helpers.ts"
import { plan, parseArgs, outcome, runStep, folderSetting, main } from "../bin/voice-memos-step.ts"
import { helperPath, helperState, readLastRun, writeLastRun, lastRunFile, type HelperState } from "../lib/helper.ts"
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

/** The step's script, as `dt run` starts it: this node, the workspace as the working folder. */
const step = (sb: Sandbox, args: string[] = [], extra: Record<string, string> = {}, cwd = sb.dir) =>
  spawnSync(process.execPath, [STEP, ...args], {
    env: sandboxed({ ...sb.env, ...extra }),
    cwd,
    encoding: "utf8",
    timeout: 180_000,
  })
const note = (sb: Sandbox) => (fs.existsSync(sb.lastRun) ? JSON.parse(fs.readFileSync(sb.lastRun, "utf8")) : null)
const lines = (text: string) => text.split("\n").filter(Boolean)
const sink = () => {
  let text = ""
  return { write: (chunk: unknown) => ((text += String(chunk)), true), text: () => text }
}
const state = (over: Partial<HelperState> = {}): HelperState => ({
  present: true,
  executable: true,
  flags: "adhoc,runtime",
  entitlements: false,
  hardened: true,
  sha256: "a".repeat(64),
  built: new Date(0),
  ...over,
})
/** A stand-in for the shell tool: prints what a test tells it to and exits with the code it is told. */
function standIn(sb: Sandbox, script: string) {
  const file = path.join(sb.dir, "stand-in-tool")
  fs.writeFileSync(file, `#!/bin/bash\n${script}\n`, { mode: 0o755 })
  return file
}

describe("where the step runs", () => {
  const home = "/home/dana"
  const env = {}

  test("not a Mac: skipped, whatever is on disk", () => {
    for (const platform of ["linux", "win32"]) {
      const p = plan({ platform, env, home, state: () => assert.fail("off a Mac nothing is probed") })
      assert.deepEqual([p.run, p.skipped, p.refused], [false, true, null])
      assert.match(p.reason, /not a Mac/)
    }
  })

  test("a Mac with no helper: skipped, with the setup pointer", () => {
    const p = plan({ platform: "darwin", env, home, state: () => state({ present: false }) })
    assert.deepEqual([p.run, p.skipped, p.refused], [false, true, null])
    assert.match(p.reason, /not built/)
    assert.match(p.reason, /npx dt-voice-memos --dry-run/)
    assert.ok(p.reason.includes(helperPath(env, home)))
  })

  test("a helper that is there and not executable: refused, never skipped, with chmod as the fix", () => {
    const p = plan({ platform: "darwin", env, home, state: () => state({ executable: false }) })
    assert.deepEqual([p.run, p.skipped], [false, false])
    assert.equal(p.refused, "not-executable")
    assert.match(p.fix, /chmod u\+x/)
    assert.equal(p.sha256, "a".repeat(64))
  })

  test("a helper that is not hardened: refused, with harden --resign as a person's fix", () => {
    for (const s of [
      state({ hardened: false, flags: "adhoc,linker-signed" }),
      state({ hardened: false, flags: "adhoc,runtime", entitlements: true }),
      state({ hardened: false, flags: null }),
    ]) {
      const p = plan({ platform: "darwin", env, home, state: () => s })
      assert.deepEqual([p.run, p.skipped], [false, false])
      assert.equal(p.refused, "unhardened")
      assert.match(p.fix, /npx dt-voice-memos harden --resign/)
      assert.match(p.fix, /a person/)
    }
  })

  test("a hardened, executable helper: the step runs, and names the helper the tool will use", () => {
    const p = plan({ platform: "darwin", env, home, state: () => state() })
    assert.deepEqual([p.run, p.skipped, p.refused, p.reason, p.fix], [true, false, null, null, null])
    assert.equal(p.helper, "/home/dana/Library/Application Support/dreamteamer/voice-memos-helper/voice-memos-helper")
    const moved = plan({
      platform: "darwin",
      env: { VOICE_MEMOS_HELPER_DIR: "/somewhere else" },
      home,
      state: file => {
        assert.equal(file, "/somewhere else/voice-memos-helper")
        return state()
      },
    })
    assert.ok(moved.run && moved.helper === "/somewhere else/voice-memos-helper")
    // an empty variable is no variable, as in the shell tool
    assert.equal(helperPath({ VOICE_MEMOS_HELPER_DIR: "" }, home), helperPath({}, home))
  })
})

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

describe("the step's own arguments", () => {
  test("only the tool's three flags pass", () => {
    assert.deepEqual(parseArgs([]), [])
    assert.deepEqual(parseArgs(["--dry-run"]), ["--dry-run"])
    assert.deepEqual(parseArgs(["--since", "2026-11-17", "--folder", "Dana's calls", "--dry-run"]), [
      "--since",
      "2026-11-17",
      "--folder",
      "Dana's calls",
      "--dry-run",
    ])
  })
  test("anything else is refused: an unknown flag, the tool's verbs, a flag without its value, a date that is not one", () => {
    for (const argv of [
      ["--verbose"],
      ["harden"],
      ["harden", "--resign"],
      ["auto", "on"],
      ["--since"],
      ["--folder"],
      ["--folder", "--dry-run"],
      ["--since", "yesterday"],
      ["--since", "2026-11-17; rm -rf /"],
      ["Meetings"],
    ])
      assert.throws(() => parseArgs(argv), /unknown argument|needs a value|YYYY-MM-DD/, argv.join(" "))
  })
})

describe("what a run is recorded as", () => {
  const COUNTS =
    "voice memos since 2026-11-30: 2 copied, 1 already copied, 0 not downloaded — into /inbox/meeting-recordings"
  test("exit 0 is ok, with the tool's counts line and nothing else", () => {
    const out = ["copied: 2026-11-17 0930 harbor mutual renewal.m4a  (4s)", COUNTS, "next: /process-new-meetings"].join(
      "\n"
    )
    assert.deepEqual(outcome(0, out, ""), { exit: 0, outcome: "ok", summary: COUNTS, reason: null })
  })
  test("exit 3 with the helper's own line is the grant; a helper that did not finish is a failure", () => {
    const denied =
      "the helper could not read the Voice Memos store: Operation not permitted\nGrant Full Disk Access to this one file"
    assert.deepEqual(outcome(3, "", denied), {
      exit: 3,
      outcome: "grant",
      summary: null,
      reason: "Operation not permitted",
    })
    const hung = "the helper could not read the Voice Memos store: the helper did not finish\n"
    assert.equal(outcome(3, "", hung).outcome, "failed")
  })
  test("exit 4 from the tool's own gate is the refusal it names; any other code is a failure", () => {
    assert.equal(outcome(4, "", "the Voice Memos helper is there but not executable: /x").outcome, "not-executable")
    assert.equal(outcome(4, "", "the Voice Memos helper is not signed with the hardened runtime").outcome, "unhardened")
    assert.equal(outcome(1, "", "").outcome, "failed")
    assert.equal(outcome(2, "", "no inbox").outcome, "failed")
  })
  test("a line that only looks like the counts line is not kept", () => {
    const forged = "voice memos since last week, a title someone chose"
    assert.equal(outcome(0, `${forged}\n`, "").summary, null)
    assert.equal(
      outcome(0, `copied: voice memos since 2026-11-30: 9 copied, 9 already copied.m4a\n${COUNTS}\n`, "").summary,
      COUNTS
    )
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

describe("the tool is run, and its outcome recorded", () => {
  const TITLE = "harbor mutual renewal call"
  const run = async (sb: Sandbox, script: string, args: string[] = []) => {
    const out = sink()
    const err = sink()
    const record = await runStep({
      tool: standIn(sb, script),
      args,
      root: sb.dir,
      home: sb.home,
      env: sandboxed(sb.env),
      helperSha: "c".repeat(64),
      out,
      err,
    })
    return { record, out: out.text(), err: err.text() }
  }

  test("the exit code is passed on: 3 with the helper's line is the grant", async () => {
    const sb = sandbox()
    const r = await run(
      sb,
      'echo "the helper could not read the Voice Memos store: Operation not permitted" >&2; exit 3'
    )
    assert.equal(r.record.exit, 3)
    assert.equal(r.record.outcome, "grant")
    assert.equal(r.record.reason, "Operation not permitted")
    assert.equal(r.record.helper_sha256, "c".repeat(64))
    assert.deepEqual(note(sb), r.record)
  })

  test("a helper that did not finish is a failure, not a missing grant", async () => {
    const sb = sandbox()
    const r = await run(
      sb,
      'echo "the helper could not read the Voice Memos store: the helper did not finish" >&2; exit 3'
    )
    assert.equal(r.record.exit, 3)
    assert.equal(r.record.outcome, "failed")
  })

  test("the note holds the counts line and the helper's error line, and no title from any other line", async () => {
    const sb = sandbox()
    const counts = `voice memos since 2026-11-30: 1 copied, 0 already copied, 1 not downloaded — into ${sb.inbox}/meeting-recordings`
    const r = await run(
      sb,
      [
        `echo "copied: 2026-11-30 0930 ${TITLE}.m4a  (4s)"`,
        `echo "not on this Mac yet (still in iCloud?), or older than its file: ${TITLE}" >&2`,
        `echo "${counts}"`,
        'echo "next: /process-new-meetings (or /fetch-new-recordings)"',
      ].join("\n")
    )
    assert.equal(r.record.outcome, "ok")
    assert.equal(r.record.summary, counts)
    assert.equal(r.record.reason, null)
    // the person still sees every line; the note keeps none of them
    assert.match(r.out, new RegExp(TITLE))
    assert.match(r.err, new RegExp(TITLE))
    const raw = fs.readFileSync(sb.lastRun, "utf8")
    assert.doesNotMatch(raw, /harbor|mutual|renewal/i)
    assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), [
      "at",
      "dry_run",
      "exit",
      "helper_sha256",
      "outcome",
      "reason",
      "summary",
    ])
  })

  test("the tool gets the flags, the workspace and the caller's own environment", async () => {
    const sb = sandbox()
    const r = await run(
      sb,
      'printf "args:%s\\n" "$*"; printf "root:%s\\n" "$DT_WORKSPACE"; printf "cwd:%s\\n" "$PWD"; printf "home:%s\\n" "$HOME"',
      ["--dry-run", "--folder", "Dana's calls"]
    )
    assert.match(r.out, /^args:--dry-run --folder Dana's calls$/m)
    assert.ok(r.out.includes(`root:${sb.dir}\n`))
    assert.ok(r.out.includes(`cwd:${sb.dir}\n`))
    assert.ok(r.out.includes(`home:${sb.home}\n`))
    assert.equal(r.record.dry_run, true)
  })
})

describe("which Voice Memos folders", () => {
  test("the process's variable first, then the workspace's .env, then none", () => {
    const sb = sandbox()
    assert.equal(folderSetting({ env: {}, root: sb.dir }), null)
    fs.writeFileSync(path.join(sb.dir, ".env"), 'INBOX_FOLDERS="/inbox"\nVOICE_MEMOS_FOLDER=Meetings\n')
    assert.equal(folderSetting({ env: {}, root: sb.dir }), "Meetings")
    assert.equal(folderSetting({ env: { VOICE_MEMOS_FOLDER: "Northwind" }, root: sb.dir }), "Northwind")
    assert.equal(folderSetting({ env: { VOICE_MEMOS_FOLDER: "  " }, root: sb.dir }), "Meetings")
  })
  test("a name in quotes loses them; a quote inside a name stays", () => {
    const sb = sandbox()
    const read = (line: string) => {
      fs.writeFileSync(path.join(sb.dir, ".env"), `${line}\n`)
      return folderSetting({ env: {}, root: sb.dir })
    }
    assert.equal(read('VOICE_MEMOS_FOLDER="Team calls"'), "Team calls")
    assert.equal(read("VOICE_MEMOS_FOLDER='Team calls'"), "Team calls")
    assert.equal(read("VOICE_MEMOS_FOLDER=Dana's calls"), "Dana's calls")
    assert.equal(read('VOICE_MEMOS_FOLDER="Dana\'s calls"'), "Dana's calls")
    assert.equal(read("VOICE_MEMOS_FOLDER="), null)
    assert.equal(read("# VOICE_MEMOS_FOLDER=Meetings"), null)
    assert.equal(read("OTHER_VOICE_MEMOS_FOLDER=Meetings"), null)
  })
})

describe("off a Mac, through an injected platform", () => {
  test("one skipped line, exit 0, no note, and nothing built or probed", async () => {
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
      state: () => assert.fail("off a Mac nothing is probed"),
    })
    assert.equal(code, 0)
    assert.deepEqual(lines(out.text()).length, 1, out.text())
    assert.match(out.text(), /^voice memos: skipped — not a Mac/)
    assert.equal(err.text(), "")
    assert.equal(note(sb), null)
    assert.ok(!fs.existsSync(sb.helperDir))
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
      state: () => assert.fail("a usage error probes nothing"),
    })
    assert.equal(code, 2)
    assert.match(err.text(), /unknown argument: --everything/)
    assert.equal(note(sb), null)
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
    assert.equal(note(sb), null)
    assert.ok(!fs.existsSync(sb.helperDir))
  }
)

describe("the script on a Mac", { skip: macOnly }, () => {
  test("no helper: one skipped line with the setup pointer, exit 0, no note, and none is built", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    for (const args of [[], ["--dry-run"]]) {
      const r = step(sb, args)
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(lines(r.stdout).length, 1, r.stdout)
      assert.match(r.stdout, /^voice memos: skipped — /)
      assert.match(r.stdout, /npx dt-voice-memos --dry-run/)
      assert.equal(note(sb), null, "a skip wrote a note")
      assert.ok(!fs.existsSync(sb.helperDir), "a skip built a helper")
      assert.deepEqual(landed(sb), [])
    }
  })

  test("an unhardened helper: refused, exit 4, a note with its checksum, and it is never started", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    const marker = path.join(sb.dir, "started")
    buildMarkerHelper(sb.helperDir, marker)
    const was = sha256(sb.helper)
    for (const args of [["--dry-run"], []]) {
      const r = step(sb, args, { VOICE_MEMOS_VIA_HELPER: "1" })
      assert.equal(r.status, 4, `${r.stdout}\n${r.stderr}`)
      assert.match(r.stdout, /^voice memos: refused — /)
      assert.match(r.stdout, /not hardened/)
      assert.match(r.stdout, /npx dt-voice-memos harden --resign/)
      assert.deepEqual(lines(r.stdout).length, 1, r.stdout)
      const n = note(sb)
      assert.equal(n.outcome, "unhardened")
      assert.equal(n.exit, 4)
      assert.equal(n.helper_sha256, was)
      assert.equal(n.dry_run, args.includes("--dry-run"))
      assert.equal(n.summary, null)
      assert.ok(!fs.existsSync(marker), "the refused helper was started")
      assert.equal(sha256(sb.helper), was)
      assert.deepEqual(landed(sb), [])
    }
  })

  test("a helper without its execute bit: refused, exit 4, chmod named, and it is not rebuilt", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    fs.chmodSync(sb.helper, 0o644)
    const was = sha256(sb.helper)
    const r = step(sb, [], { VOICE_MEMOS_VIA_HELPER: "1" })
    assert.equal(r.status, 4, `${r.stdout}\n${r.stderr}`)
    assert.match(r.stdout, /^voice memos: refused — /)
    assert.match(r.stdout, /not executable/)
    assert.match(r.stdout, /chmod u\+x/)
    assert.equal(note(sb).outcome, "not-executable")
    assert.equal(note(sb).helper_sha256, was)
    assert.equal(sha256(sb.helper), was)
    assert.equal(fs.statSync(sb.helper).mode & 0o777, 0o644)
    assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
  })

  test("an unknown flag is a usage error: exit 2, and nothing runs", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    for (const args of [["--all"], ["harden", "--resign"], ["--since", "tomorrow"]]) {
      const r = step(sb, args)
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}\n${r.stderr}`)
      assert.match(r.stderr, /^voice-memos-step: /)
      assert.equal(r.stdout, "")
      assert.equal(note(sb), null)
      assert.deepEqual(landed(sb), [])
    }
  })

  test("with a usable helper it runs the tool: the counts, a note, and a second run that copies nothing", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const dry = step(sb, ["--dry-run", "--folder", "Meetings"])
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(dry.stdout, /2 to copy, 0 already copied, 1 not downloaded/)
    assert.deepEqual(landed(sb), [])
    assert.equal(note(sb).dry_run, true)
    const r = step(sb, ["--folder", "Meetings"])
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /2 copied, 0 already copied, 1 not downloaded/)
    assert.equal(landed(sb).length, 2)
    const n = note(sb)
    assert.equal(n.outcome, "ok")
    assert.equal(n.exit, 0)
    assert.equal(n.dry_run, false)
    assert.equal(n.helper_sha256, was)
    assert.match(
      n.summary,
      /^voice memos since \d{4}-\d{2}-\d{2}: 2 copied, 0 already copied, 1 not downloaded — into /
    )
    assert.equal(n.reason, null)
    assert.ok(Math.abs(Date.parse(n.at) - Date.now()) < 60_000, `at: ${n.at}`)
    // no memo's title is in the note, though the person saw each one
    assert.match(r.stdout, /northwind weekly/)
    assert.doesNotMatch(fs.readFileSync(sb.lastRun, "utf8"), /northwind|New Recording|icloud/i)
    const again = step(sb, ["--folder", "Meetings"])
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /0 copied, 2 already copied/)
    assert.equal(landed(sb).length, 2)
    assert.equal(sha256(sb.helper), was)
    assert.doesNotMatch(dry.stdout + r.stdout + again.stdout, /every Voice Memos folder/, "--folder was given")
  })

  test("VOICE_MEMOS_FOLDER narrows the copy; --folder wins over it; with neither, the closing line says every folder was read", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    const every = step(sb, ["--dry-run"])
    assert.equal(every.status, 0, every.stderr)
    assert.match(every.stdout, /3 to copy/)
    const closing = lines(every.stdout).at(-1) ?? ""
    assert.match(closing, /^voice memos: every Voice Memos folder was read/)
    assert.match(closing, /VOICE_MEMOS_FOLDER/)
    const set = step(sb, ["--dry-run"], { VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(set.status, 0, set.stderr)
    assert.match(set.stdout, /2 to copy/)
    assert.doesNotMatch(set.stdout, /every Voice Memos folder/)
    const flag = step(sb, ["--dry-run", "--folder", "Personal"], { VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(flag.status, 0, flag.stderr)
    assert.match(flag.stdout, /1 to copy/)
    // the workspace's .env, when the process has no such variable
    const ws = path.join(sb.dir, "workspace")
    fs.mkdirSync(ws)
    fs.writeFileSync(path.join(ws, "package.json"), "{}")
    fs.writeFileSync(path.join(ws, "package-lock.json"), "{}")
    fs.writeFileSync(path.join(ws, ".env"), "VOICE_MEMOS_FOLDER=Personal\n")
    const fromFile = step(sb, ["--dry-run"], {}, ws)
    assert.equal(fromFile.status, 0, fromFile.stderr)
    assert.match(fromFile.stdout, /1 to copy/)
    assert.doesNotMatch(fromFile.stdout, /every Voice Memos folder/)
    const named = step(sb, ["--dry-run"], { DT_WORKSPACE: ws }, sb.dir)
    assert.match(named.stdout, /1 to copy/)
  })

  test("a folder name with a quote reaches the tool whole", () => {
    const sb = sandbox()
    const folder = "Dana's réunions & calls"
    fixtureStore(sb.store, { folder })
    buildHardenedHelper(sb.helperDir)
    const r = step(sb, ["--dry-run"], { VOICE_MEMOS_FOLDER: folder })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /2 to copy/)
  })

  test("through launchd and the helper: copied once, then nothing; the helper is the same file", t => {
    if (!launchdReachable()) return t.skip(NO_LAUNCHD)
    const sb = sandbox()
    fixtureStore(sb.store, { stale: true })
    buildHardenedHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const via = { VOICE_MEMOS_VIA_HELPER: "1", VOICE_MEMOS_FOLDER: "Meetings" }
    const r = step(sb, [], via)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /2 copied, 0 already copied, 2 not downloaded/)
    assert.equal(note(sb).outcome, "ok")
    const again = step(sb, [], via)
    assert.match(again.stdout, /0 copied, 2 already copied/)
    assert.equal(sha256(sb.helper), was)
  })

  test("a helper that cannot read the store: exit 3, the grant named, and a note that says so", t => {
    if (!launchdReachable()) return t.skip(NO_LAUNCHD)
    const sb = sandbox()
    fs.mkdirSync(sb.store) // no database in it
    buildHardenedHelper(sb.helperDir)
    const r = step(sb, ["--dry-run"])
    assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`)
    assert.match(r.stderr, /voice memos: the helper did not read the store/)
    assert.match(r.stderr, /Full Disk Access/)
    assert.doesNotMatch(r.stdout, /every Voice Memos folder/, "nothing was read")
    const n = note(sb)
    assert.equal(n.outcome, "grant")
    assert.equal(n.exit, 3)
    assert.equal(typeof n.reason, "string")
    assert.equal(n.helper_sha256, sha256(sb.helper))
  })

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
    assert.deepEqual(pkg.bin, { "dt-voice-memos": "dist/bin/dt-voice-memos" })
    assert.deepEqual(pkg.dreamteamer.scripts, { "voice-memos-step": "dist/bin/voice-memos-step.js" })
    // Release 2 (cr-modules-020 Task 1) ships the frozen helper's folder too, but not the slices it is assembled from
    assert.deepEqual(pkg.files, ["README.md", "SETUP.md", "dist", "helper", "!helper/slices", "commands", "skills"])
    assert.deepEqual(Object.keys(pkg.scripts), ["prepack"])
    for (const hook of ["preinstall", "install", "postinstall", "prepare"]) assert.ok(!(hook in pkg.scripts), hook)
    const files = packedFiles("connectors-macos")
    for (const f of [
      "dist/bin/dt-voice-memos",
      "dist/bin/voice-memos-helper.swift",
      "dist/bin/voice-memos-step.js",
      "dist/lib/helper.js",
    ])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
    assert.ok(!files.some(f => f.startsWith("bin/")), "the source folder ships beside its build")
  })

  test("dt run starts it from an installed package: the skip where there is no helper, the copy where there is one", t => {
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
    assert.equal(note(sb), null)
    if (macOnly) return t.diagnostic(`the copy half: ${macOnly}`)
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    const dry = stepOf(["--dry-run"], { VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(dry.status, 0, `${dry.stdout}\n${dry.stderr}`)
    assert.match(dry.stdout, /2 to copy, 0 already copied, 1 not downloaded/)
    assert.equal(note(sb).outcome, "ok")
  })
})
