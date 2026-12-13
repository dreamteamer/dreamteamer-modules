// cr-rnd-007 line 5, standing in for the runner with `dt set` on a scratch git copy of the DealScreen fixture: an
// answer at a decides stop moves the record to the step its answer leads to, an answer the collection refuses writes
// nothing, and the plan itself writes nothing (`git status --porcelain` measured on the copy alone).
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { dealscreenWorkspace, scratchGitCopy, porcelain, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"
import { run } from "../../../tests/helpers/workspace.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const C = "dealscreen-loan-submissions"
const file = (id: string) => `data/${C}/${id}.submission.md`
const files = (lines: string[]) => lines.map(l => l.slice(3)).sort()

describe("cr-rnd-007 line 5: an answer at a stop moves the record on", () => {
  let ws: string
  const plan = () => {
    const r = planJson(ws, [WF, "--json"])
    assert.equal(r.status, 0, r.err + r.out)
    return r.json
  }
  const step = (p: any, n: number) => p.steps[n - 1]
  before(() => {
    ws = scratchGitCopy(dealscreenWorkspace())
  })

  test("a plan writes nothing", () => {
    plan()
    assert.deepEqual(porcelain(ws), [])
  })

  test("intake_review=confirmed on clean: step 2 lets it go, step 3 lists it; only clean's file changed", () => {
    assert.deepEqual(step(plan(), 2).held, ["clean"])
    const r = run(ws, ["set", `${C}/clean`, "intake_review=confirmed"])
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const p = plan()
    assert.ok(!step(p, 2).held.includes("clean"))
    assert.deepEqual(step(p, 3).set, ["clean"])
    assert.deepEqual(files(porcelain(ws)), [file("clean")])
  })

  test("decline=overridden with no reason is refused naming decline_reason, and nothing moves", () => {
    const before = plan()
    const r = run(ws, ["set", `${C}/knockout-decline`, "decline=overridden"])
    assert.equal(r.status, 1, r.stderr + r.stdout)
    assert.match(r.stderr + r.stdout, /decline_reason/)
    assert.deepEqual(files(porcelain(ws)), [file("clean")])
    assert.deepEqual(plan(), before)
    assert.deepEqual(step(before, 4).held, ["knockout-decline"])
  })

  test("decline=overridden with a reason: step 5 lists it", () => {
    const r = run(ws, [
      "set",
      `${C}/knockout-decline`,
      "decline=overridden",
      "decline_reason=Sponsor track record outweighs the size rule",
    ])
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const p = plan()
    assert.ok(step(p, 5).set.includes("knockout-decline"), JSON.stringify(step(p, 5)))
    assert.ok(!step(p, 4).held.includes("knockout-decline"))
    assert.deepEqual(files(porcelain(ws)), [file("clean"), file("knockout-decline")].sort())
  })

  test("decline=approved on a copy of the drafted decline: it leaves every step after 4 (the case ends there)", () => {
    const src = fs.readFileSync(path.join(ws, file("knockout-decline")), "utf8")
    // the copy as it stood before the answers: drafted, unanswered
    fs.writeFileSync(
      path.join(ws, file("knockout-decline-b")),
      src
        .replace(/^name: .*$/m, "name: Knockout decline b")
        .replace(/^decline: .*\n/m, "")
        .replace(/^decline_reason: .*\n/m, "")
    )
    assert.ok(step(plan(), 4).held.includes("knockout-decline-b"))
    const r = run(ws, ["set", `${C}/knockout-decline-b`, "decline=approved"])
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const p = plan()
    for (const s of p.steps.filter((x: any) => x.n >= 4))
      assert.ok(!(s.set ?? []).includes("knockout-decline-b"), `step ${s.n} (${s.name})`)
    assert.deepEqual(files(porcelain(ws)), [file("clean"), file("knockout-decline"), file("knockout-decline-b")].sort())
  })
})
