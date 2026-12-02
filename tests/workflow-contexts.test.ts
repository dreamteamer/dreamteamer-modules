// The two status contexts branch protection on `main` requires by name, `ci` and `leak-scan`, and the
// triggers that make them report on every pushed branch (cr-modules-001, design D-a and D-b). A renamed
// job would leave protection waiting for a context that never reports, which blocks every push to main
// until someone edits the rule — so the names are pinned here, before they can orphan a required check.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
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
