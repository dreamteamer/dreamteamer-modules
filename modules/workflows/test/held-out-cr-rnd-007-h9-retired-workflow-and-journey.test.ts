// Held-out cr-rnd-007-h9: a retired workflow, and a journey naming a retired workflow, are refused with exit 1 naming
// the workflow, and print no plan.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { dealscreenWorkspace, editWorkflow, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"

describe("held-out h9: a retired workflow is refused, directly and through its journey", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  const results: Record<string, ReturnType<typeof planJson>> = {}
  before(() => {
    const ws = dealscreenWorkspace()
    editWorkflow(ws, doc => {
      doc.status = "retired"
    })
    results[WF] = planJson(ws, [WF, "--json"])
    results[JOURNEY] = planJson(ws, [JOURNEY, "--json"])
  })

  for (const target of [WF, JOURNEY])
    test(`plan ${target} --json: exit 1 naming ${WF} as retired, no plan JSON`, () => {
      const r = results[target]
      assert.equal(r.status, 1, r.err + r.out)
      assert.match(r.err, /workflows\/dealscreen-cre-loan-pre-screen is retired/)
      assert.equal(r.json, null, r.out)
      assert.doesNotMatch(r.out, /"steps"/)
    })
})
