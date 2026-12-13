// Held-out cr-rnd-007-h3: --record naming a record no step walks leaves every set unchanged; one a step's where
// excludes empties that step's set and is never forced in.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { dealscreenWorkspace, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const LISTS = ["set", "eligible", "held", "run", "run_invocation", "held_invocation"]
const OTHERS = ["hard-stop", "knockout-decline", "refer"]
const names = (invocation: string, id: string) => new RegExp(`(^|[\\s,/])${id}($|[\\s,])`).test(invocation)

describe("held-out h3: --record outside every walked set, or excluded by a step's where", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let base: ReturnType<typeof planJson>
  let contact: ReturnType<typeof planJson>
  let clean: ReturnType<typeof planJson>
  before(() => {
    const ws = dealscreenWorkspace()
    base = planJson(ws, [WF, "--json"])
    contact = planJson(ws, [WF, "--json", "--record", "contacts/riverside-brokerage-lee"])
    clean = planJson(ws, [WF, "--json", "--record", "dealscreen-loan-submissions/clean"])
  })

  test("the baseline plans", () => {
    assert.equal(base.status, 0, base.err + base.out)
    assert.equal(base.json.steps.length, 8)
  })

  test("--record contacts/riverside-brokerage-lee: exit 0, every step's lists deep-equal the baseline", () => {
    assert.equal(contact.status, 0, contact.err + contact.out)
    assert.equal(contact.json.steps.length, base.json.steps.length)
    for (const [i, s] of contact.json.steps.entries())
      for (const k of LISTS) assert.deepEqual(s[k], base.json.steps[i][k], `step ${s.n} ${k}`)
  })

  test("--record dealscreen-loan-submissions/clean: exit 0; step 2's set and held are [clean]", () => {
    assert.equal(clean.status, 0, clean.err + clean.out)
    const s2 = clean.json.steps[1]
    assert.equal(s2.n, 2)
    assert.deepEqual(s2.set, ["clean"])
    assert.deepEqual(s2.held, ["clean"])
  })

  test("--record …/clean: steps 1 and 3 to 8 have set [], eligible/held/run [], and [] invocations on command steps", () => {
    for (const n of [1, 3, 4, 5, 6, 7, 8]) {
      const s = clean.json.steps[n - 1]
      assert.equal(s.n, n)
      assert.deepEqual(s.set, [], `step ${n} set`)
      assert.deepEqual(s.held, [], `step ${n} held`)
      if (s.command) {
        for (const k of ["eligible", "run", "run_invocation", "held_invocation"])
          assert.deepEqual(s[k], [], `step ${n} ${k}`)
      } else {
        // a no-command step carries no eligible or run: absent is the closest to [] it can be
        for (const k of ["eligible", "run"]) assert.ok(s[k] === undefined || (Array.isArray(s[k]) && !s[k].length))
      }
    }
  })

  test("--record …/clean: no step lists an id other than clean", () => {
    for (const s of clean.json.steps) {
      for (const k of ["set", "eligible", "held", "run"])
        for (const id of s[k] ?? []) assert.equal(id, "clean", `step ${s.n} ${k}`)
      for (const k of ["run_invocation", "held_invocation"])
        for (const inv of s[k] ?? []) for (const o of OTHERS) assert.ok(!names(inv, o), `step ${s.n} ${k}: ${inv}`)
      for (const id of Object.keys(s.linked ?? {})) assert.equal(id, "clean", `step ${s.n} linked`)
    }
  })
})
