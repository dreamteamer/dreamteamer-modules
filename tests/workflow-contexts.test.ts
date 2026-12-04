// The two status contexts branch protection on `main` requires by name, `ci` and `leak-scan`, and the
// triggers that make them report on every pushed branch (cr-modules-001, design D-a and D-b). A renamed
// job would leave protection waiting for a context that never reports, which blocks every push to main
// until someone edits the rule — so the names are pinned here, before they can orphan a required check.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import os from "node:os"
import yaml from "js-yaml"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
const load = name => yaml.load(fs.readFileSync(path.join(ROOT, ".github", "workflows", name), "utf8"))
const ci = load("ci.yml")
const leakScan = load("leak-scan.yml")

for (const [label, wf] of [
  ["ci.yml", ci],
  ["leak-scan.yml", leakScan],
]) {
  test(`${label} runs on a push to every branch and on pull requests, never on tags`, () => {
    assert.deepStrictEqual(wf.on.push.branches, ["**"])
    assert.ok("pull_request" in wf.on, "pull_request trigger missing")
    assert.equal(wf.on.push.tags, undefined, "tags belong to release.yml")
  })
}

test("leak-scan's job reports the context 'leak-scan'", () => {
  assert.equal(leakScan.jobs.scan.name, "leak-scan")
})

test("ci.yml has a job 'ci' that needs verify and connectors-macos, always runs, and passes only when both succeeded", () => {
  const job = ci.jobs.ci
  assert.ok(job, "no job 'ci'")
  assert.equal(job.name ?? "ci", "ci")
  assert.deepStrictEqual([job.needs].flat().sort(), ["connectors-macos", "verify"])
  assert.equal(job.if, "always()")
  const env = Object.assign({}, ...job.steps.map(s => s.env ?? {}))
  assert.equal(env.VERIFY_RESULT, "${{ needs.verify.result }}")
  assert.equal(env.MACOS_RESULT, "${{ needs.connectors-macos.result }}")
  const run = job.steps
    .map(s => s.run)
    .filter(Boolean)
    .join("\n")
  const go = (verify, macos) =>
    spawnSync("bash", ["-e", "-c", run], {
      env: { ...process.env, VERIFY_RESULT: verify, MACOS_RESULT: macos },
      encoding: "utf8",
    })
  assert.equal(go("success", "success").status, 0)
  for (const bad of ["failure", "cancelled", "skipped", ""]) {
    for (const [verify, macos] of [
      [bad, "success"],
      ["success", bad],
      [bad, bad],
    ]) {
      const r = go(verify, macos)
      assert.equal(r.status, 1, `verify "${verify}" with connectors-macos "${macos}" must fail the ci context`)
      assert.match(r.stdout, /::error::/)
    }
  }
})

// The connector's Mac-only tests (the helper is signed with the hardened runtime; injected code does not run in
// it; an unhardened helper is refused) run nowhere on Linux, so a push that dropped the signing step would be
// green on every shard. The macOS job is part of the one required context, and there a Mac-only test may not skip.
test("ci.yml has a job 'connectors-macos' on a macOS runner that runs the connector's tests, where a Mac-only test may not skip", () => {
  const job = ci.jobs["connectors-macos"]
  assert.ok(job, "no job 'connectors-macos'")
  assert.match(String(job["runs-on"]), /^macos-/)
  assert.equal(job.if, undefined, "a job that can be skipped is a required context that reads as passed")
  assert.equal(job["continue-on-error"], undefined)
  const runs = job.steps.map(s => s.run).filter(Boolean)
  const at = cmd => runs.findIndex(r => r.trim() === cmd)
  assert.ok(at("npm ci") >= 0, "no `npm ci` step")
  assert.ok(at("npm run build") > at("npm ci"), "`npm run build` must follow `npm ci`")
  const tests = job.steps.find(s => (s.run ?? "").trim() === "node scripts/test.ts --only=connectors-macos")
  assert.ok(tests, "no step runs `node scripts/test.ts --only=connectors-macos`")
  assert.ok(job.steps.indexOf(tests) > job.steps.findIndex(s => (s.run ?? "").trim() === "npm run build"))
  assert.strictEqual(
    tests.env?.VOICE_MEMOS_TESTS_REQUIRED,
    "1",
    "the variable that turns a Mac-only skip into a failure"
  )
  assert.equal(tests["continue-on-error"], undefined)
  assert.ok(
    job.steps.some(s => /actions\/setup-node@/.test(s.uses ?? "") && String(s.with?.["node-version"]) === "22"),
    "the suites run on Node 22"
  )
})

// line 20 (cr-modules-020): the macOS job builds the helper from its committed slices (scripts/build.ts, which leaves
// no helper when a slice differs from its pin) before the line-11 file checks run, with ffmpeg on the runner (the .qta
// tests need it, and a missing tool is a failure there), and says in an annotation when the runner's Swift toolchain is
// not the lock's, so the rebuild test is never green by a silent skip. A failing step fails the job, and the job's
// result fails the `ci` context (the test above).
test("line 20: the macOS job installs ffmpeg and builds before the connector's tests, which include the line-11 file checks", () => {
  const steps = ci.jobs["connectors-macos"].steps
  const at = pred => steps.findIndex(pred)
  const build = at(s => (s.run ?? "").trim() === "npm run build")
  const ffmpeg = at(s => /^brew install ffmpeg$/m.test(s.run ?? ""))
  const tests = at(s => (s.run ?? "").trim() === "node scripts/test.ts --only=connectors-macos")
  assert.ok(build >= 0, "no `npm run build` step")
  assert.ok(ffmpeg >= 0, "no step installs ffmpeg")
  assert.ok(tests > build && tests > ffmpeg, "the tests run before the build or before ffmpeg is there")
  assert.strictEqual(steps[tests].env?.VOICE_MEMOS_TESTS_REQUIRED, "1")
  for (const s of steps)
    assert.equal(s["continue-on-error"], undefined, `${s.name ?? s.run} may fail without failing the job`)
  const listed = spawnSync("node", ["scripts/test.ts", "--only=connectors-macos", "--list"], {
    cwd: ROOT,
    encoding: "utf8",
  })
  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /modules\/connectors-macos\/test\/helper-frozen\.test\.ts/)
  assert.match(listed.stdout, /modules\/connectors-macos\/test\/package-scan\.test\.ts/)
})

test("line 20: the macOS job compares the runner's swiftc with the lock's toolchain and annotates the run when they differ", () => {
  const steps = ci.jobs["connectors-macos"].steps
  const step = steps.find(s => /swiftc --version/.test(s.run ?? ""))
  assert.ok(step, "no step compares `swiftc --version` with the lock")
  const tests = steps.findIndex(s => (s.run ?? "").trim() === "node scripts/test.ts --only=connectors-macos")
  assert.ok(steps.indexOf(step) < tests, "the comparison comes before the tests, so it reports when they fail")
  const pinned = JSON.parse(
    fs.readFileSync(path.join(ROOT, "modules", "connectors-macos", "helper", "helper.lock.json"), "utf8")
  ).toolchain
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "swiftc-standin-"))
  const go = said => {
    fs.writeFileSync(path.join(bin, "swiftc"), `#!/bin/bash\necho ${JSON.stringify(said)} >&2\necho "Target: x"\n`, {
      mode: 0o755,
    })
    return spawnSync("bash", ["-e", "-c", step.run], {
      cwd: ROOT,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    })
  }
  try {
    const same = go(pinned)
    assert.equal(same.status, 0, same.stderr)
    assert.doesNotMatch(same.stdout, /::warning/)
    assert.match(same.stdout, /rebuild compared/)
    const other = "swift-driver version: 1.0 Apple Swift version 5.9 (swiftlang-5.9)"
    const differ = go(other)
    assert.equal(differ.status, 0, differ.stderr)
    assert.ok(
      differ.stdout.includes(
        `::warning title=connectors-macos · rebuild not compared::rebuild not compared: runner ${other}, pinned ${pinned}`
      ),
      differ.stdout
    )
  } finally {
    fs.rmSync(bin, { recursive: true, force: true })
  }
})

// ── the runbook a person follows works once main is protected (design D-h) ────────────────────────
// docs/extensions-* are historical (CLAUDE.md rule 11) and keep their old runbook; README.md is the
// current one.
test("README releases through a pushed branch fast-forwarded to main, and no current doc pushes main", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8")
  assert.match(readme, /git push origin <branch>:main/)
  assert.match(readme, /scripts\/take-in\.sh/)
  assert.match(readme, /`ci` and `leak-scan`/)
  for (const doc of ["README.md", "CLAUDE.md"]) {
    assert.doesNotMatch(
      fs.readFileSync(path.join(ROOT, doc), "utf8"),
      /git push origin main\b/,
      `${doc} still pushes main directly`
    )
  }
})
