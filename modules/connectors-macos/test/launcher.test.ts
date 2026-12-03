// CONNECTORS-MACOS 0.3.0: the shipped launcher (spec 9.5), run for real.
//
// The launcher the engine uses, with a `dev.dreamteamer.test.` label prefix (the one prefix a test may load into the
// user's real launchd domain) and the logic variant with `--test-home` as its program: it writes the one-shot plist
// under the temporary home's C/state/<key>/, bootstraps it with the real launchctl, waits for the answer, boots it
// out and cleans up. Never skipped under VOICE_MEMOS_TESTS_REQUIRED=1 where the domain can be reached.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  buildLogicVariant,
  syntheticStore,
  cOf,
  launchdReachable,
  loadedJobs,
  workspaceIn,
  census,
} from "./helpers.ts"
import { launchdLauncher, HELPER_LABEL_PREFIX, TIMEOUTS } from "../lib/voiceMemos/launcher.ts"
import { workspaceKey, workspaceFiles } from "../lib/voiceMemos/paths.ts"

after(cleanupSandboxes)

const PREFIX = `dev.dreamteamer.test.voice-memos-launcher.${process.pid}.`

describe("line 6: shipped launcher", { skip: macOnly }, () => {
  test("line 6: shipped launcher: the helper's label prefix and the timeouts are the spec's", () => {
    assert.equal(HELPER_LABEL_PREFIX, "dev.dreamteamer.voice-memos-helper.")
    assert.deepEqual(TIMEOUTS, { probe: 120_000, list: 120_000, export: 1_800_000 })
  })

  test("line 6: shipped launcher: real launchctl starts the helper once, the answer is read, and nothing is left loaded or on disk", async () => {
    assert.ok(
      launchdReachable(),
      "the user's launchd domain cannot be reached here: the shipped launcher cannot be run"
    )
    const sb = sandbox()
    sandboxed(sb.env)
    syntheticStore(sb.home)
    const key = workspaceKey(workspaceIn(sb))
    const launch = launchdLauncher({
      home: sb.home,
      key,
      program: buildLogicVariant(),
      extraArgs: ["--test-home", sb.home],
      labelPrefix: PREFIX,
    })
    const job = `t-${process.pid}-1`
    const before = Date.now()
    const listed = await launch("list", job, ["--folder", "Meetings"])
    assert.equal(listed.outcome, "answered", JSON.stringify(listed))
    assert.equal(listed.result?.outcome, "ok")
    assert.ok((listed.result?.memos ?? []).length > 0)
    assert.ok(Date.now() - before < 60_000)
    // cleaned up: no label of the test loaded, no plist, no result, no database copy
    assert.deepEqual(loadedJobs(PREFIX), [], "a job of the launcher is still loaded")
    const c = cOf(sb.home)
    assert.deepEqual(fs.readdirSync(path.join(c, "run")), [])
    assert.deepEqual(fs.readdirSync(path.join(c, "tmp")), [])
    const dir = workspaceFiles(key, sb.home).dir
    assert.deepEqual(
      census(dir).filter(f => f.endsWith(".plist")),
      [],
      "the one-shot plist was left behind"
    )
    // an export through the same launcher, then the export folder is the engine's to remove
    const exported = await launch("export", `t-${process.pid}-2`, ["--folder", "Meetings", "--id", "M-ONE"])
    assert.equal(exported.outcome, "answered")
    assert.equal(exported.result?.results?.[0]?.state, "exported")
    assert.deepEqual(loadedJobs(PREFIX), [])
  })

  test("line 6: shipped launcher: a helper that exits without an answer is a launch failure at once, not a wait to the timeout", async () => {
    assert.ok(
      launchdReachable(),
      "the user's launchd domain cannot be reached here: the shipped launcher cannot be run"
    )
    const sb = sandbox()
    sandboxed(sb.env)
    syntheticStore(sb.home)
    const key = workspaceKey(workspaceIn(sb))
    // a link where run/ goes: the helper cannot answer inside C, says so on stdout and exits 3
    const c = cOf(sb.home)
    fs.mkdirSync(c, { recursive: true, mode: 0o700 })
    const elsewhere = path.join(sb.dir, "elsewhere")
    fs.mkdirSync(elsewhere)
    fs.symlinkSync(elsewhere, path.join(c, "run"))
    const launch = launchdLauncher({
      home: sb.home,
      key,
      program: buildLogicVariant(),
      extraArgs: ["--test-home", sb.home],
      labelPrefix: PREFIX,
    })
    const t0 = Date.now()
    const r = await launch("probe", `t-${process.pid}-3`, ["--folder", "Meetings"])
    assert.equal(r.outcome, "launch-failed", JSON.stringify(r))
    assert.ok(Date.now() - t0 < 20_000, `waited ${Date.now() - t0} ms`)
    assert.deepEqual(fs.readdirSync(elsewhere), [])
    assert.deepEqual(loadedJobs(PREFIX), [])
  })

  test("line 6: shipped launcher: a job id or a prefix outside the rules is refused before launchctl is called", async () => {
    const sb = sandbox()
    const launch = launchdLauncher({ home: sb.home, key: "abc", program: "/bin/false", labelPrefix: PREFIX })
    await assert.rejects(launch("list", "Bad_Job", []), /job/)
    assert.throws(() => launchdLauncher({ home: sb.home, key: "abc", labelPrefix: "com.example." }), /label/)
  })
})
