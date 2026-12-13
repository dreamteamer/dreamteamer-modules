// Held-out cr-rnd-007-h4: --from-step 0, negative or past the last step is a usage refusal naming the flag;
// --from-step N plans steps N onward and keeps their numbers; from a journey, alignment is checked over every step.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { dealscreenWorkspace, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"

describe("held-out h4: --from-step bounds", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  const bad = new Map<string, ReturnType<typeof planJson>>()
  let full: ReturnType<typeof planJson>
  let five: ReturnType<typeof planJson>
  let journey: ReturnType<typeof planJson>
  before(() => {
    const ws = dealscreenWorkspace()
    for (const n of ["0", "-1", "9"]) bad.set(n, planJson(ws, [WF, "--json", "--from-step", n]))
    full = planJson(ws, [WF, "--json"])
    five = planJson(ws, [WF, "--json", "--from-step", "5"])
    journey = planJson(ws, [JOURNEY, "--json", "--from-step", "7"])
  })

  for (const n of ["0", "-1", "9"])
    test(`--from-step ${n}: exit 2 naming --from-step, no plan JSON`, () => {
      const r = bad.get(n)!
      assert.equal(r.status, 2, r.err + r.out)
      assert.match(r.err, /--from-step/)
      assert.equal(r.json, null, r.out)
      assert.doesNotMatch(r.out, /"steps"/)
    })

  test("--from-step 5: exit 0, steps 5 to 8 with their numbers, each equal to the full plan's", () => {
    assert.equal(full.status, 0, full.err + full.out)
    assert.equal(five.status, 0, five.err + five.out)
    assert.deepEqual(
      five.json.steps.map((s: any) => s.n),
      [5, 6, 7, 8]
    )
    for (const s of five.json.steps) {
      const w = full.json.steps.find((x: any) => x.n === s.n)
      for (const k of ["set", "eligible", "held", "run"]) assert.deepEqual(s[k], w[k], `step ${s.n} ${k}`)
    }
  })

  test("journey --from-step 7: exit 0, aligned 8 ↔ 8, steps 7 and 8, step 8 carries the credit-team persona", () => {
    assert.equal(journey.status, 0, journey.err + journey.out)
    assert.deepEqual(journey.json.aligned, { journey: 8, workflow: 8 })
    assert.deepEqual(
      journey.json.steps.map((s: any) => s.n),
      [7, 8]
    )
    assert.equal(journey.json.steps[1].persona, "rnd/personas/credit-team")
  })
})
