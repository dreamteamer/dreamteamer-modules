// Held-out cr-rnd-007-h1: a stop_where whose keys sit inside _and/_or members or behind a one-hop is refused when a
// key is unknown (exit 1, naming step 7 and the key, no plan on stdout), and plans when every key is known.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { dealscreenWorkspace, editWorkflow, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"

const REFUSED: [string, string, string][] = [
  ["a", '{"_or":[{"reslt":"hard-stop"},{"result":"refer"}]}', "reslt"],
  ["b", '{"_and":[{"result":"hard-stop"},{"chcks":"done"}]}', "chcks"],
  ["c", '{"fndings":{"result":"hard-stop"}}', "fndings"],
  ["d", '{"findings":{"reslt":"hard-stop"}}', "reslt"],
]
const PLANNED: [string, string, string[], string[]][] = [
  ["e", '{"_or":[{"result":"hard-stop"},{"result":"refer"}]}', ["hard-stop", "refer"], []],
  ["f", '{"_and":[{"result":"hard-stop"},{"checks":"done"}]}', ["hard-stop"], ["refer"]],
  ["g", '{"findings":{"result":"hard-stop"}}', [], ["hard-stop", "refer"]],
]

describe("held-out h1: stop_where keys inside _and/_or members and behind a one-hop", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  const results = new Map<string, ReturnType<typeof planJson>>()
  before(() => {
    for (const [key, stopWhere] of [...REFUSED, ...PLANNED].map(c => [c[0], c[1]] as const)) {
      const ws = dealscreenWorkspace()
      editWorkflow(ws, doc => {
        doc.steps[6].stop_where = stopWhere
      })
      results.set(key, planJson(ws, [WF, "--json"]))
    }
  })

  for (const [key, stopWhere, unknown] of REFUSED)
    test(`${key}. stop_where ${stopWhere}: exit 1 naming step 7 and ${unknown}, no plan JSON`, () => {
      const r = results.get(key)!
      assert.equal(r.status, 1, r.err + r.out)
      const line = r.err.split("\n").find(l => l.startsWith("✖")) ?? ""
      assert.match(line, /^✖ step 7\b/, r.err)
      assert.match(line, new RegExp(`\\b${unknown}\\b`), r.err)
      assert.equal(r.json, null, r.out)
      assert.doesNotMatch(r.out, /"steps"/)
    })

  for (const [key, stopWhere, held, run] of PLANNED)
    test(`${key}. stop_where ${stopWhere}: exit 0, step 7 held ${JSON.stringify(held)} and run ${JSON.stringify(run)}`, () => {
      const r = results.get(key)!
      assert.equal(r.status, 0, r.err + r.out)
      const s = r.json.steps.find((x: any) => x.n === 7)
      assert.deepEqual(s.eligible, ["hard-stop", "refer"])
      assert.deepEqual(s.held, held)
      assert.deepEqual(s.run, run)
    })
})
