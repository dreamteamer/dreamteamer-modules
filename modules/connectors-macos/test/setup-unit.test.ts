// CONNECTORS-MACOS: the setup unit `macos-voice-memos`, which is what `dt doctor` and `dt status` say about
// the Voice Memos helper.
//
// The unit only reads. Measured here: off a Mac it is one `configured` row and nothing blocks; on a Mac each
// row takes each of its states from what is on disk (no helper, one without its execute bit, one built the
// 0.1.1 way, a hardened one), from what is on PATH, from VOICE_MEMOS_FOLDER, and from the note the step left;
// the access row vouches only for the helper that is on disk now; `inspect` is synchronous, runs nothing but
// `codesign`, and leaves the helper's bytes alone; and through the engine, on a packed install, `dt doctor`,
// `dt status` and `dt setup macos-voice-memos` print the rows and change nothing. Every home is a temporary
// folder (test/helpers.ts).
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import {
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  buildControlHelper,
  buildHardenedHelper,
  buildEntitledHelper,
  buildMarkerHelper,
  sha256,
  type Sandbox,
} from "./helpers.ts"
import { UNIT_ID, SETUP_UNIT, inspect, plan, apply } from "../lib/voiceMemosSetup.ts"
import { CSRUTIL, spawnRun, systemProtection, writeLastRun, type LastRun, type Run } from "../lib/helper.ts"
import {
  virginWorkspace,
  installPacked,
  closure,
  run,
  pkgOf,
  packedFiles,
  cleanup,
} from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)
const offMac = process.platform !== "darwin"
const STATUSES = ["ready", "configured", "unverified", "missing", "blocked"]

interface Row {
  id: string
  status: string
  title: string
  detail: string
  fix?: string
  evidence?: Record<string, unknown>
}

/** A folder holding programs of these names, to stand for PATH. */
function pathWith(sb: Sandbox, names: string[], dir = "path") {
  const bin = path.join(sb.dir, dir)
  fs.mkdirSync(bin, { recursive: true })
  for (const name of names) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  return bin
}
const EVERY_TOOL = ["sqlite3", "launchctl", "codesign", "swiftc"]
const ctxOf = (sb: Sandbox, env: Record<string, string> = {}) => ({
  root: sb.dir,
  env: sandboxed({ ...sb.env, PATH: pathWith(sb, EVERY_TOOL), ...env }),
  receiptDir: path.join(sb.dir, ".dreamteamer", "setup", UNIT_ID),
})
/**
 * A `codesign` that answers from a table instead of reading a file: the flags, and what the entitlements display
 * prints; and a `csrutil status` that says System Integrity Protection is `sip` (null: it says nothing).
 */
function codesign(flags: string | null, entitlements = "", sip: string | null = "enabled") {
  const calls: string[][] = []
  const runner: Run = (command, args) => {
    calls.push([command, ...args])
    if (command === CSRUTIL)
      return sip == null
        ? { status: 1, stdout: "", stderr: "csrutil: failed\n" }
        : { status: 0, stdout: `System Integrity Protection status: ${sip}.\n`, stderr: "" }
    if (args[0] === "-dv")
      return flags == null
        ? { status: 1, stdout: "", stderr: "code object is not signed at all\n" }
        : { status: 0, stdout: "", stderr: `CodeDirectory v=20500 size=348 flags=0x10002(${flags}) hashes=4+2\n` }
    return { status: 0, stdout: entitlements, stderr: "" }
  }
  return { run: runner, calls }
}
const HARDENED = "adhoc,runtime"
/** A file at the helper's path: not a program, which is all a unit that only reads needs. */
function fakeHelper(sb: Sandbox, mode = 0o755) {
  fs.mkdirSync(sb.helperDir, { recursive: true })
  fs.writeFileSync(sb.helper, "stands for the helper", { mode })
  return sha256(sb.helper)
}
const rowsOf = (sb: Sandbox, flags: string | null = HARDENED, env: Record<string, string> = {}, entitlements = "") =>
  inspect(ctxOf(sb, env), { platform: "darwin", run: codesign(flags, entitlements).run }).checks as Row[]
const row = (rows: Row[], id: string) => rows.find(r => r.id === id)
const ids = (rows: Row[]) => rows.map(r => r.id)
const note = (over: Partial<LastRun> = {}): LastRun => ({
  at: "2026-11-30T08:15:00.000Z",
  dry_run: true,
  exit: 0,
  outcome: "ok",
  helper_sha256: null,
  summary:
    "voice memos since 2026-11-28: 2 to copy, 1 already copied, 0 not downloaded — into /inbox/meeting-recordings",
  reason: null,
  ...over,
})
const wellFormed = (rows: Row[]) => {
  for (const r of rows) {
    assert.ok(STATUSES.includes(r.status), `${r.id}: status ${r.status}`)
    assert.ok(r.title && typeof r.detail === "string" && r.detail !== "", `${r.id}: no title or detail`)
    if (["missing", "unverified", "blocked"].includes(r.status))
      assert.ok(r.fix && r.fix.length > 10, `${r.id} is ${r.status} and names no fix`)
  }
}

describe("the unit", () => {
  test("is one unit: an id, no inputs, inspect, plan and the one apply that builds the helper", () => {
    assert.equal(UNIT_ID, "macos-voice-memos")
    assert.equal(SETUP_UNIT.id, UNIT_ID)
    assert.equal(SETUP_UNIT.version, 1)
    assert.deepEqual(SETUP_UNIT.inputs, [])
    assert.equal(SETUP_UNIT.inspect, inspect)
    assert.equal(SETUP_UNIT.plan, plan)
    assert.equal(SETUP_UNIT.apply, apply)
  })

  test("inspect is synchronous: a plain function that hands back a plain object", () => {
    const sb = sandbox()
    assert.notEqual(inspect.constructor.name, "AsyncFunction")
    const r = inspect(ctxOf(sb), { platform: "darwin", run: codesign(HARDENED).run })
    assert.equal(typeof (r as { then?: unknown }).then, "undefined")
    assert.ok(Array.isArray(r.checks))
  })

  test("plan is the same rows and, on a Mac, the one action build-helper: done over a helper, gated on swiftc and codesign", () => {
    const sb = sandbox()
    const options = { platform: "darwin", run: codesign(HARDENED).run }
    const fresh = plan(ctxOf(sb), {}, options)
    assert.deepEqual(
      fresh.actions.map(a => [a.id, a.state]),
      [["build-helper", "ready"]]
    )
    assert.deepEqual(
      fresh.actions[0].effects.map(e => e.kind),
      ["machine"]
    )
    assert.deepEqual(fresh.needs, [])
    const noSwift = plan(
      ctxOf(sb, { PATH: pathWith(sb, ["sqlite3", "launchctl", "codesign"], "no-swiftc") }),
      {},
      options
    )
    assert.equal(noSwift.actions[0].state, "blocked")
    assert.match((noSwift.actions[0] as { reason?: string }).reason ?? "", /swiftc and codesign must be on PATH first/)
    fakeHelper(sb)
    const p = plan(ctxOf(sb), {}, options)
    assert.deepEqual(
      p.actions.map(a => [a.id, a.state]),
      [["build-helper", "done"]]
    )
    assert.deepEqual(p.checks, inspect(ctxOf(sb), options).checks)
    assert.deepEqual(plan(ctxOf(sb), {}, { ...options, platform: "linux" }).actions, [], "off a Mac nothing to build")
  })
})

describe("off a Mac", () => {
  test("one row, configured, nothing blocked, nothing probed", () => {
    const sb = sandbox()
    fakeHelper(sb)
    writeLastRun(sb.home, note({ outcome: "failed", exit: 1 }))
    for (const platform of ["linux", "win32"]) {
      const { run: runner, calls } = codesign(null)
      const rows = inspect(ctxOf(sb, { PATH: pathWith(sb, [], "empty") }), { platform, run: runner }).checks as Row[]
      assert.deepEqual(ids(rows), ["macos.platform"])
      assert.equal(rows[0].status, "configured")
      assert.match(rows[0].detail, /not a Mac, nothing to set up here/)
      assert.match(rows[0].detail, /\/fetch-voice-memos is skipped/)
      assert.equal(rows[0].fix, undefined)
      assert.deepEqual(calls, [])
    }
  })
})

describe("on a Mac, each row and each of its states", () => {
  test("a Mac that never ran it: the helper is missing, hardening has no row, access is unverified", () => {
    const sb = sandbox()
    const rows = rowsOf(sb)
    wellFormed(rows)
    assert.deepEqual(ids(rows), [
      "macos.platform",
      "macos.sqlite3",
      "macos.launchctl",
      "macos.codesign",
      "macos.swiftc",
      "macos.helper",
      "macos.system-protection",
      "macos.voice-memos-folder",
      "macos.voice-memos-inbox",
      "macos.voice-memos-state",
      "macos.voice-memos-access",
    ])
    assert.equal(row(rows, "macos.platform")?.status, "ready")
    assert.equal(row(rows, "macos.helper")?.status, "missing")
    assert.match(
      row(rows, "macos.helper")?.fix ?? "",
      /dt setup macos-voice-memos --item voice-memos-helper --allow machine/
    )
    assert.match(row(rows, "macos.helper")?.fix ?? "", /Full Disk Access/)
    assert.equal(row(rows, "macos.voice-memos-access")?.status, "unverified")
    assert.ok(!fs.existsSync(sb.helperDir), "inspect made the helper folder")
  })

  test("the helper: there and not executable is blocked, with chmod and never a rebuild", () => {
    const sb = sandbox()
    fakeHelper(sb, 0o644)
    const rows = rowsOf(sb)
    wellFormed(rows)
    const helper = row(rows, "macos.helper")
    assert.equal(helper?.status, "blocked")
    assert.match(helper?.detail ?? "", /not executable/)
    assert.match(helper?.fix ?? "", /chmod u\+x/)
    assert.match(helper?.fix ?? "", /never rebuild/)
  })

  test("the helper: built and executable is configured, named by its key (never the folder's value), with the day it was built", () => {
    const sb = sandbox()
    fakeHelper(sb)
    const built = new Date(2026, 10, 17, 9, 30)
    fs.utimesSync(sb.helper, built, built)
    const helper = row(rowsOf(sb), "macos.helper")
    assert.equal(helper?.status, "configured")
    // VOICE_MEMOS_HELPER_DIR is set in the sandbox: the row names the key, never its value (cr-dt-011 cr1)
    assert.ok(!helper?.detail.includes(sb.helperDir), "the folder's value is printed")
    assert.match(helper?.detail ?? "", /voice-memos-helper in the folder VOICE_MEMOS_HELPER_DIR names/)
    assert.match(helper?.detail ?? "", /built 2026-11-17/)
  })

  test("hardening: signed with the hardened runtime is configured, with the flags", () => {
    const sb = sandbox()
    fakeHelper(sb)
    const hardening = row(rowsOf(sb, HARDENED), "macos.helper-hardening")
    assert.equal(hardening?.status, "configured")
    assert.match(hardening?.detail ?? "", /signed with the hardened runtime/)
    assert.ok(hardening?.detail.includes(HARDENED))
  })

  test("hardening: signed without it is blocked, and the fix is a person's harden --resign and the entry's switch", () => {
    const sb = sandbox()
    fakeHelper(sb)
    for (const flags of ["adhoc,linker-signed", "adhoc", null]) {
      const rows = rowsOf(sb, flags)
      wellFormed(rows)
      const hardening = row(rows, "macos.helper-hardening")
      assert.equal(hardening?.status, "blocked", String(flags))
      assert.match(hardening?.detail ?? "", /signed without the hardened runtime/)
      assert.ok(hardening?.detail.includes(flags ?? "none"))
      assert.match(hardening?.fix ?? "", /npx dt-voice-memos harden --resign/)
      assert.match(hardening?.fix ?? "", /a person, in a terminal/)
      assert.match(hardening?.fix ?? "", /off and on/)
    }
  })

  test("hardening: the runtime flag together with an entitlement is blocked all the same", () => {
    const sb = sandbox()
    fakeHelper(sb)
    const hardening = row(
      rowsOf(sb, HARDENED, {}, "[Dict]\n\t[Key] com.apple.security.get-task-allow\n"),
      "macos.helper-hardening"
    )
    assert.equal(hardening?.status, "blocked")
    assert.match(hardening?.detail ?? "", /entitlements/)
    assert.match(hardening?.fix ?? "", /npx dt-voice-memos harden --resign/)
  })

  test("tools: one row each; each one on PATH is ready; a missing one blocks its own row; swiftc counts only while no helper is built", () => {
    const sb = sandbox()
    const all = rowsOf(sb)
    for (const tool of ["sqlite3", "launchctl", "codesign", "swiftc"]) {
      assert.equal(row(all, `macos.${tool}`)?.status, "ready", tool)
      assert.equal(row(all, `macos.${tool}`)?.detail, "on PATH")
    }
    assert.ok(!all.some(r => /ffmpeg/.test(r.detail)), "ffmpeg is the recordings module's requirement, not a row here")
    const none = rowsOf(sb, HARDENED, { PATH: pathWith(sb, [], "none") })
    wellFormed(none)
    for (const tool of ["sqlite3", "launchctl", "codesign", "swiftc"]) {
      assert.equal(row(none, `macos.${tool}`)?.status, "blocked", tool)
      assert.match(row(none, `macos.${tool}`)?.detail ?? "", new RegExp(`${tool} is not on PATH`))
    }
    assert.match(row(none, "macos.swiftc")?.fix ?? "", /xcode-select --install/)
    assert.match(row(none, "macos.codesign")?.fix ?? "", /ships with macOS/)
    const noSwift = rowsOf(sb, HARDENED, { PATH: pathWith(sb, ["sqlite3", "launchctl", "codesign"], "no-swiftc") })
    assert.equal(row(noSwift, "macos.swiftc")?.status, "blocked", "swiftc builds the helper")
    assert.equal(row(noSwift, "macos.sqlite3")?.status, "ready", "one missing tool blocks only its own row")
    fakeHelper(sb)
    const built = row(
      rowsOf(sb, HARDENED, { PATH: pathWith(sb, ["sqlite3", "launchctl", "codesign"], "no-swiftc") }),
      "macos.swiftc"
    )
    assert.equal(built?.status, "configured", "a built helper needs no swiftc")
    assert.match(built?.detail ?? "", /not needed: the helper is built/)
  })

  test("the folder: set is only that folder, unset is every folder and names the setting", () => {
    const sb = sandbox()
    const every = row(rowsOf(sb), "macos.voice-memos-folder")
    assert.equal(every?.status, "configured")
    assert.match(every?.detail ?? "", /every folder/)
    assert.match(every?.detail ?? "", /VOICE_MEMOS_FOLDER/)
    const one = row(rowsOf(sb, HARDENED, { VOICE_MEMOS_FOLDER: "Dana's calls" }), "macos.voice-memos-folder")
    assert.equal(one?.status, "configured")
    assert.equal(one?.detail, "only the folder VOICE_MEMOS_FOLDER names")
    assert.ok(!JSON.stringify(one).includes("Dana's calls"), "the setting's value is never printed")
    assert.equal(
      row(rowsOf(sb, HARDENED, { VOICE_MEMOS_FOLDER: "  " }), "macos.voice-memos-folder")?.detail,
      every?.detail
    )
  })

  describe("access: what the last run proved, about the helper that is on disk now", () => {
    const access = (sb: Sandbox, flags: string | null = HARDENED) => {
      const rows = rowsOf(sb, flags)
      wellFormed(rows)
      return row(rows, "macos.voice-memos-access") as Row
    }

    test("no note: unverified, and the fix is the step's dry run", () => {
      const sb = sandbox()
      fakeHelper(sb)
      const a = access(sb)
      assert.equal(a.status, "unverified")
      assert.match(a.detail, /no run recorded/)
      assert.match(a.fix ?? "", /dt run @dreamteamer\/connectors-macos voice-memos-step --dry-run/)
    })

    test("a note about another helper, or one that names none, proves nothing about this one: unverified, never ready", () => {
      const sb = sandbox()
      fakeHelper(sb)
      for (const helper_sha256 of ["f".repeat(64), null]) {
        writeLastRun(sb.home, note({ helper_sha256 }))
        const a = access(sb)
        assert.equal(a.status, "unverified", String(helper_sha256))
        assert.match(a.detail, /not the one|names no helper/)
        assert.equal(a.evidence, undefined)
        assert.match(a.fix ?? "", /voice-memos-step --dry-run/)
      }
    })

    test("ok, by this helper: ready, the day and time, dry run or copy, the counts, and the note's time as evidence", () => {
      const sb = sandbox()
      const sha = fakeHelper(sb)
      writeLastRun(sb.home, note({ helper_sha256: sha }))
      const a = access(sb)
      assert.equal(a.status, "ready")
      assert.match(a.detail, /last read \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
      assert.match(a.detail, /dry run/)
      assert.match(a.detail, /2 to copy, 1 already copied, 0 not downloaded/)
      assert.deepEqual(a.evidence, { at: "2026-11-30T08:15:00.000Z" })
      assert.ok(!a.detail.includes("/inbox"), "the row prints the folder the note names")
      writeLastRun(sb.home, note({ helper_sha256: sha, dry_run: false, summary: null }))
      assert.match(access(sb).detail, /copy/)
    })

    test("the helper did not read the store: missing, with both fixes for the grant", () => {
      const sb = sandbox()
      const sha = fakeHelper(sb)
      writeLastRun(
        sb.home,
        note({ helper_sha256: sha, outcome: "grant", exit: 3, summary: null, reason: "Operation not permitted" })
      )
      const a = access(sb)
      assert.equal(a.status, "missing")
      assert.match(a.detail, /did not read the store at \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
      assert.match(a.fix ?? "", /Full Disk Access/)
      // the one file to grant, named by its key; harden prints its full path (cr-dt-011 cr1)
      assert.match(a.fix ?? "", /add the voice-memos-helper in the folder VOICE_MEMOS_HELPER_DIR names/)
      assert.match(a.fix ?? "", /npx dt-voice-memos harden/)
      assert.ok(!a.fix?.includes(sb.helperDir), "the fix prints the folder's value")
      assert.match(a.fix ?? "", /switch it on/)
      assert.match(a.fix ?? "", /already listed and on, switch it off and on/)
    })

    test("the last run failed: blocked, with its exit code", () => {
      const sb = sandbox()
      const sha = fakeHelper(sb)
      writeLastRun(sb.home, note({ helper_sha256: sha, outcome: "failed", exit: 7, summary: null }))
      const a = access(sb)
      assert.equal(a.status, "blocked")
      assert.match(a.detail, /failed at \d{4}-\d{2}-\d{2} \d{2}:\d{2} with exit 7/)
    })

    test("the last run was refused: blocked while the reason still holds, with the reason", () => {
      const sb = sandbox()
      const sha = fakeHelper(sb)
      writeLastRun(
        sb.home,
        note({ helper_sha256: sha, outcome: "unhardened", exit: 4, summary: null, reason: "not hardened" })
      )
      const a = access(sb, "adhoc,linker-signed")
      assert.equal(a.status, "blocked")
      assert.match(a.detail, /refused/)
      assert.match(a.detail, /not hardened/)
      fs.chmodSync(sb.helper, 0o644)
      writeLastRun(
        sb.home,
        note({ helper_sha256: sha, outcome: "not-executable", exit: 4, summary: null, reason: "not executable" })
      )
      const b = access(sb)
      assert.equal(b.status, "blocked")
      assert.match(b.detail, /not executable/)
      // its bit is back: the refusal no longer describes the helper, and nothing has read the store yet
      fs.chmodSync(sb.helper, 0o755)
      assert.equal(access(sb).status, "unverified")
    })

    test("a corrupt note, or free text in one, never reaches a row", () => {
      const sb = sandbox()
      const sha = fakeHelper(sb)
      fs.mkdirSync(path.dirname(sb.lastRun), { recursive: true })
      for (const text of ["", "{", "[]", '{"outcome":"ok"}']) {
        fs.writeFileSync(sb.lastRun, text)
        assert.equal(access(sb).status, "unverified", JSON.stringify(text))
      }
      fs.writeFileSync(
        sb.lastRun,
        JSON.stringify({
          ...note({ helper_sha256: sha }),
          summary: "priya raman intro call",
          reason: "tom whitfield\nharbor mutual",
        })
      )
      const rows = rowsOf(sb)
      assert.equal(row(rows, "macos.voice-memos-access")?.status, "ready")
      assert.doesNotMatch(JSON.stringify(rows), /priya|raman|whitfield|harbor/i)
    })
  })

  test("system protection on: configured; off: blocked, saying what it exposes; unknown: unverified", () => {
    const sb = sandbox()
    fakeHelper(sb)
    const sip = (state: string | null) => {
      const rows = inspect(ctxOf(sb), { platform: "darwin", run: codesign(HARDENED, "", state).run }).checks as Row[]
      wellFormed(rows)
      return { rows, row: row(rows, "macos.system-protection") }
    }
    const on = sip("enabled")
    assert.equal(on.row?.status, "configured")
    assert.match(on.row?.detail ?? "", /System Integrity Protection is on/)
    const off = sip("disabled")
    assert.equal(off.row?.status, "blocked", "a Mac where macOS does not enforce the hardening read as fine")
    assert.match(off.row?.detail ?? "", /System Integrity Protection is off/)
    assert.match(off.row?.detail ?? "", /run its own code inside the helper/)
    // it reports the state and never asks anyone to switch a protection off
    assert.doesNotMatch(off.row?.fix ?? "", /csrutil|disable|switch (it )?off|turn (it )?off/i)
    assert.match(off.row?.fix ?? "", /Full Disk Access entry away/)
    // the hardening row still says what the signature is: the two rows are separate facts
    assert.equal(row(off.rows, "macos.helper-hardening")?.status, "configured")
    for (const state of [null, "enabled (Custom Configuration)"]) {
      const unknown = sip(state)
      assert.equal(unknown.row?.status, "unverified", String(state))
      assert.match(unknown.row?.fix ?? "", /csrutil status/)
    }
  })

  test("the protection is read by the full path of csrutil, so a PATH without it changes nothing", () => {
    assert.equal(CSRUTIL, "/usr/bin/csrutil")
    const said = (stdout: string, status = 0) => systemProtection(() => ({ status, stdout, stderr: "" })).state
    assert.equal(said("System Integrity Protection status: enabled.\n"), "on")
    assert.equal(said("System Integrity Protection status: disabled.\n"), "off")
    assert.equal(said("System Integrity Protection status: enabled.\n", 1), "unknown")
    assert.equal(said(""), "unknown")
  })

  test("only codesign and csrutil status are run, and only to display", () => {
    const sb = sandbox()
    fakeHelper(sb)
    const { run: runner, calls } = codesign(HARDENED)
    inspect(ctxOf(sb), { platform: "darwin", run: runner })
    assert.ok(calls.length > 0)
    for (const call of calls) {
      if (call[0] === CSRUTIL) {
        assert.deepEqual(call, [CSRUTIL, "status"])
        continue
      }
      assert.equal(call[0], "codesign")
      assert.ok(["-dv", "-d"].includes(call[1]), call.join(" "))
      assert.ok(!call.includes("--force") && !call.includes("-s"), call.join(" "))
    }
  })
})

describe("on real helpers", { skip: macOnly }, () => {
  const real = (sb: Sandbox) =>
    inspect({ root: sb.dir, env: sandboxed({ ...sb.env }), receiptDir: path.join(sb.dir, "receipts") }).checks as Row[]
  const untouched = (sb: Sandbox, body: () => void) => {
    const before = { sha: sha256(sb.helper), stat: fs.statSync(sb.helper) }
    body()
    const after = fs.statSync(sb.helper)
    assert.equal(sha256(sb.helper), before.sha, "inspect changed the helper")
    assert.deepEqual([after.ino, after.mtimeMs, after.mode], [before.stat.ino, before.stat.mtimeMs, before.stat.mode])
    assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
  }

  test("a helper built the 0.1.1 way: hardening is blocked with harden --resign, and the helper is untouched", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    untouched(sb, () => {
      const rows = real(sb)
      wellFormed(rows)
      assert.equal(row(rows, "macos.helper")?.status, "configured")
      const hardening = row(rows, "macos.helper-hardening")
      assert.equal(hardening?.status, "blocked")
      assert.ok(hardening?.detail.includes("adhoc,linker-signed"))
      assert.match(hardening?.fix ?? "", /npx dt-voice-memos harden --resign/)
    })
  })

  test("a hardened helper: hardening is configured with its flags; one with an entitlement is blocked", () => {
    const sb = sandbox()
    buildHardenedHelper(sb.helperDir)
    untouched(sb, () => {
      const hardening = row(real(sb), "macos.helper-hardening")
      assert.equal(hardening?.status, "configured")
      assert.ok(hardening?.detail.includes("adhoc,runtime"))
    })
    const other = sandbox()
    buildEntitledHelper(other.helperDir)
    assert.equal(row(real(other), "macos.helper-hardening")?.status, "blocked")
  })

  test("a program at the helper's path is never started by a look at it", () => {
    const sb = sandbox()
    const marker = path.join(sb.dir, "started")
    buildMarkerHelper(sb.helperDir, marker)
    untouched(sb, () => {
      real(sb)
      plan({ root: sb.dir, env: sandboxed({ ...sb.env }), receiptDir: path.join(sb.dir, "receipts") }, {})
    })
    assert.ok(!fs.existsSync(marker), "inspect started the program at the helper's path")
  })
})

describe("through the engine, on a packed install", () => {
  test("the package ships the unit: an extension entry, SETUP.md, and no file for a background job", () => {
    const pkg = pkgOf("connectors-macos")
    assert.equal(pkg.dreamteamer.extension, "./dist/lib/activate.js")
    const files = packedFiles("connectors-macos")
    for (const f of ["dist/lib/activate.js", "dist/lib/voiceMemosSetup.js", "SETUP.md"])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
  })

  const installed = () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const compiled = run(root, ["compile"])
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
    "a Mac with a 0.1.x helper: dt doctor prints the rows, dt status the one line, dt setup changes nothing",
    { skip: macOnly },
    () => {
      const root = installed()
      const sb = sandbox()
      buildControlHelper(sb.helperDir)
      const was = { sha: sha256(sb.helper), stat: fs.statSync(sb.helper), git: tracked(root) }
      const env = sandboxed({ ...sb.env })

      const doctor = run(root, ["doctor"], env)
      assert.equal(doctor.status, 0, doctor.stderr)
      const rows = section(doctor.stdout)
      assert.match(rows[0], /UNAVAILABLE/)
      const text = rows.join("\n")
      assert.match(text, /✔ platform/)
      for (const tool of ["sqlite3", "launchctl", "codesign", "swiftc"]) assert.match(text, new RegExp(`✔ ${tool} {2}`))
      assert.match(text, /✔ helper {2}/)
      assert.match(text, /✖ helper hardening {2}signed without the hardened runtime \(flags: adhoc,linker-signed\)/)
      assert.match(text, /fix: a person, in a terminal of their own: npx dt-voice-memos harden --resign/)
      assert.match(text, /✔ Voice Memos folder {2}every folder/)
      assert.match(text, /⚠ Voice Memos access {2}no run recorded/)
      assert.equal(run(root, ["doctor", "--strict"], env).status, 1, "a helper that is not hardened is not available")

      const status = run(root, ["status"], env)
      assert.equal(status.status, 0, status.stderr)
      const line = status.stdout.split("\n").filter(l => l.includes(UNIT_ID))
      assert.equal(line.length, 1, status.stdout)
      assert.match(line[0], /macos-voice-memos\s+blocked\s+helper hardening — signed without the hardened runtime/)
      assert.match(line[0], /→ a person, in a terminal of their own: npx dt-voice-memos harden --resign/)

      const setup = run(root, ["setup", UNIT_ID, "--no-input"], env)
      assert.notEqual(setup.status, null, setup.stderr)
      assert.doesNotMatch(setup.stdout + setup.stderr, /harden: |re-signed|built the helper/)

      const now = fs.statSync(sb.helper)
      assert.equal(sha256(sb.helper), was.sha, "a read-only verb changed the helper")
      assert.deepEqual([now.ino, now.mtimeMs, now.mode], [was.stat.ino, was.stat.mtimeMs, was.stat.mode])
      assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
      assert.ok(!fs.existsSync(sb.lastRun), "a read-only verb wrote the last-run note")
      assert.equal(tracked(root), was.git, "dt setup changed the workspace")
    }
  )

  test(
    "a Mac with a hardened helper and a good note: every row is fine, and dt status reads ready with the day verified",
    { skip: macOnly },
    () => {
      const root = installed()
      const sb = sandbox()
      buildHardenedHelper(sb.helperDir)
      // a Mac that copied before has the copy record's folder: one VOICE_MEMOS_STATE names that is not there reads missing
      fs.mkdirSync(path.dirname(sb.state), { recursive: true })
      const at = "2026-11-30T08:15:00.000Z"
      writeLastRun(sb.home, note({ at, helper_sha256: sha256(sb.helper) }))
      const env = sandboxed({ ...sb.env, VOICE_MEMOS_FOLDER: "Meetings" })
      const doctor = run(root, ["doctor"], env)
      const rows = section(doctor.stdout)
      // READY only where macOS enforces the hardening: a runner with System Integrity Protection off is not
      if (systemProtection(spawnRun()).state !== "on") {
        assert.doesNotMatch(rows[0], /READY/, "the unit reads ready where macOS does not enforce the hardening")
        assert.match(rows.join("\n"), /✖ system protection {2}System Integrity Protection is off/)
        return
      }
      assert.match(rows[0], /READY/)
      assert.match(rows.join("\n"), /✔ system protection {2}System Integrity Protection is on/)
      assert.match(rows.join("\n"), /✔ Voice Memos folder {2}only the folder VOICE_MEMOS_FOLDER names/)
      assert.doesNotMatch(doctor.stdout, /Meetings"/, "the setting's value is never printed")
      assert.match(
        rows.join("\n"),
        /✔ Voice Memos access {2}last read \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(dry run\) · since 2026-11-28: 2 to copy, 1 already copied, 0 not downloaded$/m
      )
      const line = run(root, ["status"], env)
        .stdout.split("\n")
        .filter(l => l.includes(UNIT_ID))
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
      const doctor = run(root, ["doctor"], env)
      assert.equal(doctor.status, 0, doctor.stderr)
      const rows = section(doctor.stdout)
      assert.match(rows[0], /READY/)
      // beside the platform row, only the module's items, each reading not needed here (they are macOS only)
      assert.match(rows[1], /✔ platform {2}not a Mac, nothing to set up here/)
      for (const r of rows.slice(2)) assert.match(r, /not needed here/, rows.join("\n"))
      const line = run(root, ["status"], env)
        .stdout.split("\n")
        .filter(l => l.includes(UNIT_ID))
      assert.equal(line.length, 1)
      assert.match(line[0], /macos-voice-memos\s+ready\s*$/)
      const without = virginWorkspace()
      installPacked(without, [...closure("recordings")])
      assert.equal(run(without, ["compile"]).status, 0)
      assert.equal(run(root, ["doctor", "--strict"], env).status, run(without, ["doctor", "--strict"], env).status)
    }
  )
})
