// HELD-OUT (cr-rnd-005-h5-empty-and-missing-steps): a journey with `steps: []` and a journey with no steps key check as
// they do on main (0 violations), and the export reports each as "in scope with no steps", throws nothing and keeps
// every other journey. Written by the test writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { seeded, put, run, out, linesFor, journey, journeyFile, exportFrom } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const EMPTY = "h5-empty-steps"
const NONE = "h5-no-steps-key"

describe("held-out h5: steps: [] and no steps key", () => {
  const ws = seeded()
  put(ws, journeyFile(EMPTY), journey(EMPTY, null, "steps: []\n"))
  put(ws, journeyFile(NONE), journey(NONE, null))

  test("dt check reports 0 violations for both", () => {
    const r = run(ws, ["check"])
    for (const k of [EMPTY, NONE])
      assert.deepEqual(linesFor(out(r), journeyFile(k)), [], `dt check prints lines for ${k}:\n${out(r)}`)
    assert.ok(!out(r).includes(journeyFile(EMPTY)) && !out(r).includes(journeyFile(NONE)), out(r))
    assert.equal(r.status, 0, out(r))
    assert.match(out(r), /✔ 0 violations/)
  })

  test("the export reports each as 'in scope with no steps', throws nothing, and keeps every other journey", () => {
    let res: ReturnType<typeof exportFrom> | null = null
    assert.doesNotThrow(() => {
      res = exportFrom(ws)
    })
    const { result } = res!
    for (const k of [EMPTY, NONE])
      assert.ok(
        result.errors.includes(`rnd/user-journeys/${k}: in scope with no steps`),
        `no 'in scope with no steps' for ${k}:\n${result.errors.join("\n")}`
      )
    const kept = result.journeys.journeys.map((j: any) => j.key).sort()
    assert.deepEqual(kept, ["apply-for-a-grant", "see-the-home"])
    assert.deepEqual(
      result.errors.filter((e: string) => !/in scope with no steps/.test(e)),
      [],
      "the export fails on something else"
    )
  })
})
