// cr-rnd-007 line 2, first clause, on the shipped workflows: each record-scope step's set is exactly what
// `dt list --where` gives for its filter (range filled), and eligible reaches across every binding of a step's command
// — software-factory's `/rnd:review` is bound six times on change requests, and a record ready under the `--deploy` or
// `--design` binding is as eligible as one ready under the first (plan review round 2). Also line 6 on a namespaced
// collection: `--record rnd/change-requests/cr-live` narrows the change-request steps only.
import { test, describe, before, after } from "node:test"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import assert from "node:assert"
import {
  factoryWorkspace,
  seedFactory,
  cleanupFactory,
  ids,
  CUSTOMER,
  SOFTWARE,
  RANGE,
} from "./helpers/factory-workspace.ts"
import { planJson } from "./helpers/cr-rnd-007.ts"
import { run, cleanup, MODULES } from "../../../tests/helpers/workspace.ts"

after(() => {
  cleanupFactory()
  cleanup()
})

const [FROM, TO] = RANGE.split("..")
function planned(ws: string, target: string, args: string[] = []) {
  const r = planJson(ws, [target, "--json", "--range", RANGE, ...args])
  assert.equal(r.status, 0, r.err + r.out)
  return r.json
}
/** The ids an engine invocation names for a collection (`<collection>/<id>` tokens). */
const named = (invocations: string[], collection: string) =>
  invocations.flatMap(inv =>
    inv
      .split(/[\s,]+/)
      .filter(t => t.startsWith(`${collection}/`))
      .map(t => t.slice(collection.length + 1))
  )
const sorted = (a: string[]) => [...a].sort()

/** The shipped workflows' steps, read from the source the install copies verbatim. */
const SOURCE: Record<string, any[]> = Object.fromEntries(
  [
    [CUSTOMER, path.join(MODULES, "workflows", "data", "workflows", "customer-factory.workflow.md")],
    [SOFTWARE, path.join(MODULES, "rnd", "data", "workflows", "software-factory.workflow.md")],
  ].map(([wf, f]) => [wf, (yaml.load(fs.readFileSync(f, "utf8").split(/^---\s*$/m)[1]) as any).steps])
)

// every engine run happens in `before`: a describe body that throws reports no failure at all
let ws: string
let checked: { status: number; stdout: string; stderr: string }
let plans: Record<string, any>
let one: any
before(() => {
  ws = factoryWorkspace()
  checked = run(ws, ["check"])
  seedFactory(ws)
  plans = { [CUSTOMER]: planned(ws, CUSTOMER), [SOFTWARE]: planned(ws, SOFTWARE) }
  one = planned(ws, SOFTWARE, ["--record", "rnd/change-requests/cr-live"])
})

describe("cr-rnd-007 line 2a: the shipped workflows' sets are dt list's", () => {
  test("both workflows installed and unedited: dt check 0 violations", () => {
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
    assert.match(checked.stdout + checked.stderr, /0 violations/)
  })

  for (const [wf, steps] of Object.entries(SOURCE))
    describe(wf, () => {
      steps.forEach((src: any, i: number) => {
        if (!src.where) return
        test(`step ${i + 1} (${src.name}): its set is dt list's, admitting some seeded records and excluding others`, () => {
          const s = plans[wf].steps[i]
          assert.equal(s.name, src.name)
          assert.equal(s.scope, "record")
          const filled = src.where.replaceAll("$from", FROM).replaceAll("$to", TO)
          const listed = run(ws, ["list", s.collection, "--where", filled, "--json"])
          assert.equal(listed.status, 0, listed.stderr)
          assert.deepEqual(sorted(s.set), sorted(JSON.parse(listed.stdout).map((r: any) => r.id)))
          const all = ids(ws, s.collection)
          assert.ok(s.set.length > 0, `nothing seeded passes ${src.where}`)
          assert.ok(s.set.length < all.length, `nothing seeded fails ${src.where}`)
        })
      })
      test("on every record-scope step, the ids run_invocation names are exactly run", () => {
        for (const s of plans[wf].steps.filter((x: any) => x.scope === "record" && x.command))
          assert.deepEqual(sorted(named(s.run_invocation, s.collection)), sorted(s.run), `step ${s.n} (${s.name})`)
      })
    })

  describe("eligible reaches every binding of the step's command (software-factory's /rnd:review)", () => {
    const step = (name: string) => plans[SOFTWARE].steps.find((s: any) => s.name === name)

    test("accept the live changes: cr-live, ready under the --deploy binding, is eligible and runs", () => {
      const s = step("accept the live changes")
      assert.ok(s.eligible.includes("cr-live") && s.run.includes("cr-live"), JSON.stringify(s))
      assert.ok(s.run_invocation.some((i: string) => /(^|\s)rnd\/change-requests\/cr-live(\s|$)/.test(i)))
    })
    test("review the change requests: cr-ready (base) and cr-drafted (--design) both run, by different invocations", () => {
      const s = step("review the change requests")
      for (const id of ["cr-ready", "cr-drafted"])
        assert.ok(s.eligible.includes(id) && s.run.includes(id), `${id}: ${JSON.stringify(s)}`)
      const of = (id: string) =>
        s.run_invocation.findIndex((i: string) => named([i], "rnd/change-requests").includes(id))
      assert.ok(of("cr-ready") >= 0 && of("cr-drafted") >= 0)
      assert.notEqual(of("cr-ready"), of("cr-drafted"))
    })
    test("review the plans: the draft plan is eligible and runs", () => {
      const s = step("review the plans")
      const draft = s.set.find((id: string) => id.endsWith("--draft-plan"))
      assert.ok(draft && s.eligible.includes(draft) && s.run.includes(draft), JSON.stringify(s))
    })
  })

  describe("cr-rnd-007 line 6 on a namespaced collection: --record rnd/change-requests/cr-live", () => {
    test("every change-request step's set is its own ∩ [cr-live]; cr-live reaches accept the live changes", () => {
      const whole = plans[SOFTWARE]
      for (const [i, s] of one.steps.entries()) {
        if (s.collection !== "rnd/change-requests" || s.scope !== "record") continue
        assert.deepEqual(
          s.set,
          whole.steps[i].set.filter((id: string) => id === "cr-live"),
          `step ${s.n} (${s.name})`
        )
      }
      assert.deepEqual(one.steps.find((s: any) => s.name === "accept the live changes").set, ["cr-live"])
    })
    test("steps over other collections plan as without --record", () => {
      for (const [i, s] of one.steps.entries())
        if (s.collection !== "rnd/change-requests")
          assert.deepEqual(s, plans[SOFTWARE].steps[i], `step ${s.n} (${s.name})`)
    })
  })
})
