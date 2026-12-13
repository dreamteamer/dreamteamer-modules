// Held-out cr-rnd-007-h7: a journey system step with a screen and no command aligns with any workflow step — a
// no-command stop (step 4) and a command step (step 3) alike.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { dealscreenWorkspace, editJourney, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"

after(cleanupDealscreen)

const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"

describe("held-out h7: a screen-only system step aligns", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let unedited: ReturnType<typeof planJson>
  let four: ReturnType<typeof planJson>
  let three: ReturnType<typeof planJson>
  before(() => {
    unedited = planJson(dealscreenWorkspace(), [JOURNEY, "--json"])
    const a = dealscreenWorkspace()
    editJourney(a, doc => {
      doc.steps[3] = { system: true, screen: "rnd/screens/dealscreen-decline-approval" }
    })
    four = planJson(a, [JOURNEY, "--json"])
    const b = dealscreenWorkspace()
    editJourney(b, doc => {
      doc.steps[2] = { system: true, screen: "rnd/screens/dealscreen-intake-review" }
    })
    three = planJson(b, [JOURNEY, "--json"])
  })

  test("the unedited journey plans", () => {
    assert.equal(unedited.status, 0, unedited.err + unedited.out)
  })

  for (const [what, get] of [
    ["step 4 screen-only (faces a no-command stop)", () => four],
    ["step 3 screen-only (faces the knockout-rules command step)", () => three],
  ] as [string, () => ReturnType<typeof planJson>][])
    test(`${what}: exit 0, aligned 8 ↔ 8, no alignment refusal`, () => {
      const r = get()
      assert.equal(r.status, 0, r.err + r.out)
      assert.deepEqual(r.json.aligned, { journey: 8, workflow: 8 })
      assert.doesNotMatch(r.err, /↔/)
      assert.doesNotMatch(r.err, /^✖/m)
    })

  test("step 4 screen-only: step 4's persona is null; its stop and approver are unchanged", () => {
    const s = four.json.steps[3]
    const u = unedited.json.steps[3]
    assert.equal(s.persona, null)
    assert.equal(s.stop, u.stop)
    assert.deepEqual(s.approver, u.approver)
  })

  test("step 3 screen-only: step 3's set and eligible equal the unedited plan's", () => {
    const s = three.json.steps[2]
    const u = unedited.json.steps[2]
    assert.deepEqual(s.set, u.set)
    assert.deepEqual(s.eligible, u.eligible)
  })
})
