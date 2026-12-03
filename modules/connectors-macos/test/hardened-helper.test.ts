// CONNECTORS-MACOS: the helper is hardened where it is built, and the copy starts only a hardened one.
//
// The helper is the one program a person grants Full Disk Access. Built the 0.1.1 way it loads a library named
// in DYLD_INSERT_LIBRARIES, so any program of the same user could run its own code inside the process that
// holds the grant. Measured here on helpers built in a temporary folder, against a synthetic store: the helper
// the tool builds carries the hardened runtime and no entitlements, runs none of the injected code, and still
// copies the store; a helper that is there and is not hardened, or not executable, is never started and never
// replaced. No test reads the real store or touches a helper under the real home (test/helpers.ts).
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import {
  TOOL,
  NEEDED,
  macOnly,
  macOnlySkip,
  missingTools,
  required,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  tool,
  startHelper,
  fixtureStore,
  landed,
  buildControlHelper,
  buildHardenedHelper,
  buildMarkerHelper,
  buildEntitledHelper,
  injectLibrary,
  sha256,
  flags,
  entitlements,
  launchOnce,
  launchdReachable,
  loadedJobs,
  toolJobLoaded,
  NO_LAUNCHD,
  TEST_JOB_PREFIX,
  type Sandbox,
} from "./helpers.ts"
import { spawnRun, systemProtection } from "../lib/helper.ts"
import { inspect } from "../lib/voiceMemosSetup.ts"

after(cleanupSandboxes)
const VIA_HELPER = { VOICE_MEMOS_VIA_HELPER: "1" }

/**
 * Whether macOS enforces the hardened runtime on this machine. Where System Integrity Protection is on, an
 * injected library must not run in the hardened helper. Where it is off (measured on 3 Dec 2026: GitHub's macOS
 * runners), macOS lets it run in any program, so refusal cannot be proven there; the test then asserts what is
 * true there instead, says plainly what it could not prove, and never skips. A state macOS does not report is a
 * failure, never a pass.
 */
const PROTECTION = process.platform === "darwin" ? systemProtection(spawnRun()) : { state: "unknown", said: "" }
const NOT_PROVEN =
  "NOT PROVEN HERE: System Integrity Protection is off on this machine, so macOS does not enforce the hardened runtime and an injected library runs in any program; refusal is proven only on a Mac where it is on"
function unenforced(t: { diagnostic: (m: string) => void }, sb: Sandbox, marker: string) {
  if (PROTECTION.state === "on") return false
  assert.equal(
    PROTECTION.state,
    "off",
    `macOS did not say whether System Integrity Protection is on: ${PROTECTION.said}`
  )
  // what is true here: the helper is still the hardened build, the injection ran as this OS allows, and the
  // setup unit says this machine does not enforce the hardening instead of reading ready
  assert.ok(flags(sb.helper)?.split(",").includes("runtime"), `flags: ${flags(sb.helper)}`)
  assert.equal(entitlements(sb.helper), "")
  assert.ok(fs.existsSync(marker), "protection is reported off and the injection did not run: measure again")
  const rows = inspect({ root: sb.dir, env: sandboxed({ ...sb.env }) }).checks
  const sip = rows.find(r => r.id === "macos.system-protection")
  assert.equal(sip?.status, "blocked", JSON.stringify(sip))
  t.diagnostic(NOT_PROVEN)
  process.stdout.write(`::warning title=connectors-macos::${NOT_PROVEN}\n`)
  return true
}
const identity = (file: string) => {
  const s = fs.statSync(file)
  return { sha256: sha256(file), inode: s.ino, modified: s.mtimeMs, mode: s.mode & 0o777 }
}

describe("where a Mac-only test runs", () => {
  test("it is skipped off a Mac or without the tools, with the reason, unless it is required: then it runs, and fails", () => {
    const off = { platform: "linux", missing: NEEDED }
    const bare = { platform: "darwin", missing: ["swiftc"] }
    const mac = { platform: "darwin", missing: [] }
    assert.match(String(macOnlySkip({ ...off, required: false })), /macOS with swiftc, codesign and sqlite3 only/)
    assert.match(String(macOnlySkip({ ...bare, required: false })), /macOS with swiftc/)
    assert.equal(macOnlySkip({ ...off, required: true }), false)
    assert.equal(macOnlySkip({ ...bare, required: true }), false)
    assert.equal(macOnlySkip({ ...mac, required: false }), false)
    assert.equal(macOnlySkip({ ...mac, required: true }), false)
  })
  test(
    "VOICE_MEMOS_TESTS_REQUIRED=1: this is a Mac with every tool the tests need",
    { skip: !required && "only where VOICE_MEMOS_TESTS_REQUIRED=1 is set" },
    () => {
      assert.equal(process.platform, "darwin", "the Mac-only tests are required here, and this is not a Mac")
      assert.deepEqual(missingTools, [], "the Mac-only tests are required here, and these tools are not on PATH")
      assert.equal(macOnly, false)
    }
  )
})

describe("the helper the tool builds", { skip: macOnly }, () => {
  let sb: Sandbox, lib: string, audio: number, first: ReturnType<typeof tool>
  before(() => {
    sb = sandbox()
    audio = fixtureStore(sb.store, { stale: true }).audio
    lib = injectLibrary(path.join(sb.dir, "inject"))
    assert.ok(!fs.existsSync(sb.helperDir), "the helper folder starts empty")
    // a dry run reads the store too, so it builds the helper; whether launchd then starts it is test (d)'s
    first = tool(sb, ["--dry-run"], VIA_HELPER)
  })

  test("built on an empty helper folder, it carries the runtime flag and no entitlements", () => {
    assert.match(first.stdout, /built the helper: /, first.stderr)
    assert.ok(fs.existsSync(sb.helper), "no helper was built")
    assert.ok(flags(sb.helper)?.split(",").includes("runtime"), `flags: ${flags(sb.helper)}`)
    assert.equal(entitlements(sb.helper), "", "the built helper carries entitlements")
    assert.equal(identity(sb.helper).mode & 0o100, 0o100, "the built helper is not executable")
    assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"], "the build left something beside the helper")
  })

  test("started with DYLD_INSERT_LIBRARIES it runs none of the injected code, and still copies the store", t => {
    const stage = fs.mkdtempSync(path.join(sb.dir, "stage-"))
    const marker = path.join(sb.dir, "marker-direct-hardened")
    const r = startHelper(sb.helper, [sb.store, stage, "0"], { DYLD_INSERT_LIBRARIES: lib, INJECT_MARKER: marker })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.readFileSync(path.join(stage, ".done"), "utf8"), `ok ${audio}\n`)
    if (unenforced(t, sb, marker)) return
    assert.ok(!fs.existsSync(marker), "injected code ran inside the hardened helper")
  })

  test("a control helper built the 0.1.1 way does run the injected code", () => {
    const control = buildControlHelper(path.join(sb.dir, "control"))
    assert.ok(!flags(control)?.split(",").includes("runtime"), `the control helper is hardened: ${flags(control)}`)
    const stage = fs.mkdtempSync(path.join(sb.dir, "stage-"))
    const marker = path.join(sb.dir, "marker-direct-control")
    const r = startHelper(control, [sb.store, stage, "0"], { DYLD_INSERT_LIBRARIES: lib, INJECT_MARKER: marker })
    assert.equal(r.status, 0, r.stderr)
    assert.ok(
      fs.existsSync(marker),
      "the control shows nothing: its injection did not run, so the test above proves nothing"
    )
  })

  test("the same pair as one-shot launchd jobs, the way the tool starts the helper", async t => {
    const start = async (program: string, name: string) => {
      const stage = fs.mkdtempSync(path.join(sb.dir, "stage-"))
      const marker = path.join(sb.dir, `marker-launchd-${name}`)
      const job = await launchOnce({
        program,
        args: [sb.store, stage, "0"],
        env: { DYLD_INSERT_LIBRARIES: lib, INJECT_MARKER: marker },
        done: path.join(stage, ".done"),
      })
      return job && { ...job, stage, marker }
    }
    const hardened = await start(sb.helper, "hardened")
    if (!hardened) return t.skip(NO_LAUNCHD)
    assert.ok(hardened.finished, "the hardened helper did not finish as a launchd job")
    assert.equal(fs.readFileSync(path.join(hardened.stage, ".done"), "utf8"), `ok ${audio}\n`)
    if (!unenforced(t, sb, hardened.marker))
      assert.ok(!fs.existsSync(hardened.marker), "injected code ran inside the hardened helper under launchd")
    const control = await start(buildControlHelper(path.join(sb.dir, "control-launchd")), "control")
    assert.ok(control?.finished, "the control helper did not finish as a launchd job")
    assert.ok(fs.existsSync(control.marker), "the control's injection did not run under launchd")
    assert.deepEqual(loadedJobs(`${TEST_JOB_PREFIX}${process.pid}.`), [], "a test job is still loaded")
  })

  test("VOICE_MEMOS_VIA_HELPER=1 copies through launchd and the built helper; a second run copies nothing; no job is left", t => {
    if (!launchdReachable()) return t.skip(NO_LAUNCHD)
    assert.equal(first.status, 0, first.stderr)
    const r = tool(sb, ["--folder", "Meetings"], VIA_HELPER)
    assert.equal(r.status, 0, r.stderr)
    // the memo whose audio is older than the window is in the database and not in what the helper staged:
    // a copy that had read the store directly would have taken it
    assert.match(r.stdout, /2 copied, 0 already copied, 2 not downloaded/)
    assert.match(r.stderr, /older than its file: priya tom follow up/)
    const files = landed(sb)
    assert.equal(files.length, 2, files.join(", "))
    assert.ok(files.includes("2026 11 17 0930 northwind weekly dana sam.m4a"))
    assert.ok(files.some(f => /^\d{4}-\d{2}-\d{2} \d{4} New Recording 3\.m4a$/.test(f)))
    const again = tool(sb, ["--folder", "Meetings"], VIA_HELPER)
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /0 copied, 2 already copied/)
    assert.equal(landed(sb).length, 2)
    for (const done of [first, r, again]) assert.ok(!toolJobLoaded(done.pid), "a job of the package is still loaded")
  })

  test("a helper that is built is never built again: later runs leave the same file", () => {
    const was = identity(sb.helper)
    const r = tool(sb, ["--dry-run"], VIA_HELPER)
    assert.doesNotMatch(r.stdout, /built the helper/)
    assert.deepEqual(identity(sb.helper), was)
    assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
  })
})

describe(
  "a helper that is there and cannot be used is refused, never started and never replaced",
  { skip: macOnly },
  () => {
    const refused = (sb: Sandbox, args: string[], fix: RegExp, marker?: string) => {
      const was = identity(sb.helper)
      const r = tool(sb, args, VIA_HELPER)
      assert.equal(r.status, 4, `exit ${r.status}\n${r.stdout}\n${r.stderr}`)
      assert.match(r.stderr, fix)
      assert.doesNotMatch(r.stdout, /copied|to copy|built the helper/)
      assert.deepEqual(landed(sb), [], "a refused run copied something")
      if (marker) assert.ok(!fs.existsSync(marker), "the helper was started")
      assert.deepEqual(identity(sb.helper), was, "the helper was changed")
      assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
    }

    test("not hardened: exit 4 as a dry run and as a copy, naming harden --resign", () => {
      const sb = sandbox()
      fixtureStore(sb.store)
      const marker = path.join(sb.dir, "started")
      buildMarkerHelper(sb.helperDir, marker)
      assert.ok(!flags(sb.helper)?.split(",").includes("runtime"))
      for (const args of [["--dry-run"], []]) {
        refused(sb, args, /not signed with the hardened runtime/, marker)
        refused(sb, args, /npx dt-voice-memos harden --resign/, marker)
      }
    })

    test("hardened but not executable: exit 4 as a dry run and as a copy, naming chmod and never a rebuild", () => {
      const sb = sandbox()
      fixtureStore(sb.store)
      buildHardenedHelper(sb.helperDir)
      fs.chmodSync(sb.helper, 0o644)
      for (const args of [["--dry-run"], []]) {
        refused(sb, args, /not executable/)
        refused(sb, args, /chmod u\+x/)
      }
    })

    test("the runtime flag together with an entitlement is not hardened: exit 4, and the message says so", () => {
      const sb = sandbox()
      fixtureStore(sb.store)
      buildEntitledHelper(sb.helperDir)
      assert.ok(flags(sb.helper)?.split(",").includes("runtime"), "the fixture lost its runtime flag")
      assert.notEqual(entitlements(sb.helper), "", "the fixture carries no entitlement")
      for (const args of [["--dry-run"], []]) {
        refused(sb, args, /carries entitlements beside the hardened runtime, so it is not hardened/)
        refused(sb, args, /npx dt-voice-memos harden --resign/)
      }
    })

    test("a link at the helper's path that leads to an unhardened program is refused like the program itself", () => {
      const sb = sandbox()
      fixtureStore(sb.store)
      const marker = path.join(sb.dir, "started")
      const target = buildMarkerHelper(path.join(sb.dir, "elsewhere"), marker)
      const was = sha256(target)
      fs.mkdirSync(sb.helperDir, { recursive: true })
      fs.symlinkSync(target, sb.helper)
      for (const args of [["--dry-run"], []]) {
        const r = tool(sb, args, VIA_HELPER)
        assert.equal(r.status, 4, `exit ${r.status}\n${r.stderr}`)
        assert.ok(!fs.existsSync(marker), "the program behind the link was started")
        assert.ok(fs.lstatSync(sb.helper).isSymbolicLink(), "the link was replaced")
        assert.equal(sha256(target), was)
        assert.deepEqual(landed(sb), [])
      }
    })
  }
)

describe("the first build", { skip: macOnly }, () => {
  test("two first runs at the same moment leave one hardened helper and no build folder", async () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    const pids: (number | undefined)[] = []
    const run = () =>
      new Promise<number | null>(resolve => {
        const child = spawn(TOOL, ["--dry-run"], {
          env: sandboxed({ ...sb.env, ...VIA_HELPER }),
          cwd: sb.dir,
          stdio: "ignore",
        })
        pids.push(child.pid)
        child.on("close", code => resolve(code))
      })
    const codes = await Promise.all([run(), run()])
    assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"], "a build folder was left, or no helper")
    assert.ok(flags(sb.helper)?.split(",").includes("runtime"), `flags: ${flags(sb.helper)}`)
    assert.equal(entitlements(sb.helper), "")
    assert.equal(fs.statSync(sb.helper).nlink, 1, "the helper is still linked from a build folder")
    if (launchdReachable()) assert.deepEqual(codes, [0, 0])
    for (const pid of pids) assert.ok(!toolJobLoaded(pid), "a job of the package is still loaded")
  })

  test("a home folder and a Voice Memos folder whose names hold spaces, accents, a quote and an ampersand", t => {
    const sb = sandbox("Dana Orén's home & more")
    const folder = "Dana's réunions & calls"
    fixtureStore(sb.store, { folder })
    const built = tool(sb, ["--dry-run", "--folder", folder], VIA_HELPER)
    assert.match(built.stdout, /built the helper: /, built.stderr)
    assert.ok(flags(sb.helper)?.split(",").includes("runtime"))
    if (!launchdReachable()) return t.skip(NO_LAUNCHD)
    assert.equal(built.status, 0, built.stderr)
    assert.match(built.stdout, /2 to copy, 0 already copied, 1 not downloaded/)
    const r = tool(sb, ["--folder", folder], VIA_HELPER)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /2 copied, 0 already copied, 1 not downloaded/)
    assert.equal(landed(sb).length, 2)
    // a quote in the name stays part of the name: no folder has it, so the copy says so and takes nothing
    // (had the quote changed the query, the folder check would have counted every folder and copied memos)
    const other = tool(sb, ["--dry-run", "--folder", "Meetings' OR '1'='1"], VIA_HELPER)
    assert.equal(other.status, 5, `a quote in the folder name changed the query: ${other.stdout}${other.stderr}`)
    assert.match(other.stderr, /no Voice Memos folder is named "Meetings' OR '1'='1" \(from --folder\)/)
    assert.doesNotMatch(other.stdout, /to copy/)
  })
})

describe("a build that cannot be signed leaves nothing behind", { skip: macOnly }, () => {
  const withCodesign = (script: string) => {
    const sb = sandbox()
    fixtureStore(sb.store)
    const bin = path.join(sb.dir, "stand-in")
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, "codesign"), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    const r = tool(sb, ["--dry-run"], { ...VIA_HELPER, PATH: `${bin}${path.delimiter}${sb.env.PATH}` })
    return { sb, r }
  }
  const nothingLeft = (sb: Sandbox) => {
    assert.ok(!fs.existsSync(sb.helper), "a helper that is not hardened was left in place")
    assert.deepEqual(fs.existsSync(sb.helperDir) ? fs.readdirSync(sb.helperDir) : [], [], "the build's folder was left")
    assert.deepEqual(landed(sb), [])
  }

  test("codesign fails: the tool stops with a message, and the helper's path stays empty", () => {
    const { sb, r } = withCodesign("exit 1")
    assert.equal(r.status, 1, `exit ${r.status}\n${r.stderr}`)
    assert.match(r.stderr, /could not sign the helper/)
    nothingLeft(sb)
  })

  test("codesign says it signed and did not: the unhardened build is not moved into place", () => {
    const { sb, r } = withCodesign("exit 0")
    assert.equal(r.status, 1, `exit ${r.status}\n${r.stderr}`)
    assert.match(r.stderr, /is not hardened/)
    nothingLeft(sb)
  })
})

test(
  "a helper that could not read the store: exit 3, and the message says both what to add and what to switch off and on",
  { skip: macOnly },
  t => {
    if (!launchdReachable()) return t.skip(NO_LAUNCHD)
    const sb = sandbox()
    fs.mkdirSync(sb.store) // a store folder with no database in it: the helper's read fails
    buildHardenedHelper(sb.helperDir)
    const was = identity(sb.helper)
    const r = tool(sb, ["--dry-run"])
    assert.equal(r.status, 3, `exit ${r.status}\n${r.stderr}`)
    assert.match(r.stderr, /^the helper could not read the Voice Memos store: /m)
    assert.ok(r.stderr.includes(sb.helper), "the message does not print the one file to grant")
    assert.match(r.stderr, /Full Disk Access/)
    assert.match(r.stderr, /already listed and on, switch it off and on/)
    assert.deepEqual(identity(sb.helper), was)
    assert.ok(!toolJobLoaded(r.pid), "a job of the package is still loaded")
  }
)
