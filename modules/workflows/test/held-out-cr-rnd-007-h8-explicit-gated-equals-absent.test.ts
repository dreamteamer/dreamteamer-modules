// Held-out cr-rnd-007-h8: an explicit mode gated plans identically to a workflow with no mode — on DealScreen (which
// carries mode: gated) with the key removed, and on customer-factory (shipped with no mode) with mode: gated added.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { dealscreenWorkspace, editWorkflow, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"
import { factoryWorkspace, seedFactory, cleanupFactory, CUSTOMER } from "./helpers/factory-workspace.ts"

after(() => {
  cleanupFactory()
  cleanupDealscreen()
})

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const RANGE = "2026-10-20..2026-11-02"
const KEYS = [
  "set",
  "eligible",
  "held",
  "run",
  "run_once",
  "held_once",
  "run_invocation",
  "held_invocation",
  "invocation",
]

function editCustomer(ws: string, fn: (doc: any) => void) {
  const f = path.join(ws, "data", "workflows", "customer-factory.workflow.md")
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(fs.readFileSync(f, "utf8"))!
  const doc: any = yaml.load(m[1])
  fn(doc)
  fs.writeFileSync(f, `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n${m[2]}`)
}

describe("held-out h8: explicit gated equals absent", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  const pairs: Record<string, [ReturnType<typeof planJson>, ReturnType<typeof planJson>]> = {}
  before(() => {
    const ds = dealscreenWorkspace()
    const dsWith = planJson(ds, [WF, "--json"])
    const dsCopy = dealscreenWorkspace()
    editWorkflow(dsCopy, doc => {
      delete doc.mode
    })
    pairs.dealscreen = [dsWith, planJson(dsCopy, [WF, "--json"])]

    // seeded so the record-scope steps over the range have records to compare (the shipped workflow is unedited)
    const cf = factoryWorkspace()
    seedFactory(cf)
    const cfWithout = planJson(cf, [CUSTOMER, "--range", RANGE, "--json"])
    editCustomer(cf, doc => {
      doc.mode = "gated"
    })
    pairs["customer-factory"] = [cfWithout, planJson(cf, [CUSTOMER, "--range", RANGE, "--json"])]
  })

  for (const which of ["dealscreen", "customer-factory"])
    describe(which, () => {
      test("every run exits 0", () => {
        for (const r of pairs[which]) assert.equal(r.status, 0, r.err + r.out)
      })
      test("the pair is deep-equal, top-level mode gated included", () => {
        const [a, b] = pairs[which]
        assert.equal(a.json.mode, "gated")
        assert.equal(b.json.mode, "gated")
        assert.deepEqual(a.json, b.json)
      })
      test("every step's set, eligible, held, run, run_once, held_once and invocations match", () => {
        const [a, b] = pairs[which]
        assert.equal(a.json.steps.length, b.json.steps.length)
        for (const [i, s] of a.json.steps.entries())
          for (const k of KEYS) assert.deepEqual(s[k], b.json.steps[i][k], `step ${s.n} ${k}`)
      })
    })

  test("customer-factory: the comparison is not vacuous (some record-scope step has records)", () => {
    const [a] = pairs["customer-factory"]
    assert.ok(
      a.json.steps.some((s: any) => s.scope === "record" && s.set && s.set.length),
      JSON.stringify(a.json.steps.map((s: any) => s.set))
    )
  })
})
