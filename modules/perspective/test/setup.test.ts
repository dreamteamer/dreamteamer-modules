// The perspective SETUP UNIT: pure — its check, and the env action its plan names (cr-dt-007: the engine
// writes .env, the unit has no apply) — and through the engine under test, where the write happens.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { SETUP_UNIT } from "../lib/perspectiveSetup.ts"
import {
  virginWorkspace,
  packedInto,
  run,
  cleanup,
  ENGINE_VERSION,
  engineMeets,
  closure,
} from "../../../tests/helpers/workspace.ts"

after(cleanup)
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-perspective-")))
const ctx = (root, env) => ({
  root,
  env,
  tty: false,
  receiptDir: path.join(root, ".dreamteamer", "setup", "perspective"),
})

describe("perspective: ASANA_PAT, a secret", () => {
  test("unset → missing (optional); the plan names one env action and no apply; the value never appears in a check", () => {
    const root = tmp()
    const c = ctx(root, { PATH: process.env.PATH })
    assert.equal(SETUP_UNIT.inspect(c).checks[0].status, "missing")
    assert.equal(SETUP_UNIT.inputs[0].required, false)
    assert.equal((SETUP_UNIT as any).apply, undefined)
    const p = SETUP_UNIT.plan(c, { asana_pat: "secret-token-123" })
    assert.equal(p.checks[0].status, "configured")
    assert.doesNotMatch(JSON.stringify(p.checks), /secret-token-123/)
    assert.deepEqual(
      p.actions.map(a => [a.id, Object.keys((a as { env?: object }).env ?? {})]),
      [["set-asana_pat", ["ASANA_PAT"]]]
    )
    assert.equal(SETUP_UNIT.plan(c, {}).actions[0].state, "needs-input")
    assert.equal(
      SETUP_UNIT.inspect(c).checks[0].fix,
      "dt env set ASANA_PAT",
      "a secret is typed in a terminal, never --input"
    )
  })
  test("a token a layer already holds is satisfied: the engine fills the input from it, and nothing is written (ENV D16)", () => {
    const c = ctx(tmp(), { PATH: process.env.PATH, ASANA_PAT: "held-token-9" })
    const p: any = SETUP_UNIT.plan(c, { asana_pat: "held-token-9" })
    assert.equal(p.actions[0].state, "done")
    assert.equal(p.actions[0].env, undefined, "no env action: the held token is never copied into .env")
    assert.doesNotMatch(JSON.stringify(p), /held-token-9/)
    assert.equal((SETUP_UNIT.plan(c, {}) as any).actions[0].state, "done")
    const typed: any = SETUP_UNIT.plan(c, { asana_pat: "typed-token-10" })
    assert.deepEqual(typed.actions[0].env, { ASANA_PAT: "typed-token-10" }, "a newly typed token is written")
  })
})

describe(
  "through the engine",
  {
    skip:
      !engineMeets("perspective") &&
      `needs engine ${JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).dreamteamer.engine}, this is ${ENGINE_VERSION}`,
  },
  () => {
    test("ASANA_PAT is a secret (cr-dt-012): dt status's fix is dt env set ASANA_PAT, and dt setup refuses it on a command line, never printing it", () => {
      const root = virginWorkspace()
      const from = packedInto(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-from-")), ...closure("perspective"))
      const i = run(root, ["install", "@dreamteamer/perspective", "--from", from, "--no-input"])
      assert.equal(i.status, 0, i.stderr + i.stdout)
      assert.match(
        run(root, ["status"]).stdout,
        /perspective\s+configured\s+ASANA_PAT missing\s+→ dt env set ASANA_PAT/
      )
      const SECRET = "pat-value-never-printed-42"
      const r = run(root, ["setup", "perspective", "--input", `asana_pat=${SECRET}`, "--json"])
      assert.equal(r.status, 2, r.stderr + r.stdout)
      assert.ok(!(r.stdout + r.stderr).includes(SECRET), "never printed")
      assert.ok(!fs.readFileSync(path.join(root, ".env"), "utf8").includes(SECRET), "never written from a command line")
    })
  }
)
