// Held-out cr-rnd-007-h2: $from and $to inside a stop_where are replaced exactly as in the where, so a dated stop holds
// exactly the dated records. Customer-factory step 8 (critique the selling calls) over --range 2026-10-20..2026-10-27,
// with two eligible meetings: A inside the range, B after $to and before today.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { factoryWorkspace, cleanupFactory, ids, CUSTOMER } from "./helpers/factory-workspace.ts"
import { planJson } from "./helpers/cr-rnd-007.ts"
import { run, cleanup } from "../../../tests/helpers/workspace.ts"

after(() => {
  cleanupFactory()
  cleanup()
})

const RANGE = "2026-10-20..2026-10-27"
const STEP = "critique the selling calls"

function editCustomer(ws: string, fn: (doc: any) => void) {
  const f = path.join(ws, "data", "workflows", "customer-factory.workflow.md")
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(fs.readFileSync(f, "utf8"))!
  const doc: any = yaml.load(m[1])
  fn(doc)
  fs.writeFileSync(f, `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n${m[2]}`)
}
function put(ws: string, rel: string, fields: Record<string, unknown>) {
  const f = path.join(ws, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, `---\n${yaml.dump(fields, { lineWidth: -1 })}---\n`)
}
/** `dt add <collection> --<field> <value>…`; returns the new record's id. */
function add(ws: string, collection: string, fields: Record<string, string>): string {
  const before = new Set(ids(ws, collection))
  const args = ["add", collection, ...Object.entries(fields).flatMap(([k, v]) => [`--${k}`, v])]
  const r = run(ws, args)
  if (r.status !== 0) throw new Error(`dt ${args.join(" ")}: ${r.stderr}${r.stdout}`)
  const added = ids(ws, collection).filter(id => !before.has(id))
  if (added.length !== 1) throw new Error(`dt ${args.join(" ")}: added ${added.join(", ") || "nothing"}`)
  return added[0]
}
function fileOf(ws: string, ref: string): string {
  const r = run(ws, ["get", ref, "--json"])
  if (r.status !== 0) throw new Error(`dt get ${ref}: ${r.stderr}`)
  return path.join(ws, JSON.parse(r.stdout).$file)
}
/** The meeting, with a company, no analyses, and one transcribed recording (what the analyze-meetings binding asks). */
function meeting(ws: string, name: string, starts: string): string {
  const id = add(ws, "meetings", { name, starts, company: "companies/northwind" })
  const rec = add(ws, "meeting-recordings", { name: `${name} audio`, date: starts })
  const f = fileOf(ws, `meeting-recordings/${rec}`)
  fs.writeFileSync(
    f,
    fs
      .readFileSync(f, "utf8")
      .replace(/^---\n/, `---\nmeeting: meetings/${id}\ntranscription:\n  language: en\n  segments: 1\n`)
  )
  return id
}
const names = (invocation: string, id: string) => new RegExp(`(^|[\\s,/])${id}($|[\\s,])`).test(invocation)

describe("held-out h2: $from and $to inside a stop_where", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let A: string
  let B: string
  const runs: [string, ReturnType<typeof planJson>][] = []
  before(() => {
    const ws = factoryWorkspace()
    put(ws, "data/companies/northwind.company.md", { name: "Northwind" })
    A = meeting(ws, "Northwind range call", "2026-10-22T10:00:00+02:00")
    B = meeting(ws, "Northwind later call", "2026-11-05T10:00:00+02:00")
    for (const c of ["companies", "meetings", "meeting-recordings"]) {
      const r = run(ws, ["relations", "rebuild", c])
      if (r.status !== 0) throw new Error(`relations rebuild ${c}: ${r.stderr}${r.stdout}`)
    }
    for (const stopWhere of ['{"starts":{"_lte":"$to"}}', '{"starts":{"_gte":"$from","_lte":"$to"}}']) {
      editCustomer(ws, doc => {
        doc.steps.find((s: any) => s.name === STEP).stop_where = stopWhere
      })
      runs.push([stopWhere, planJson(ws, [CUSTOMER, "--range", RANGE, "--json"])])
    }
  })

  test("both meetings are in step 8's eligible set (the seed holds)", () => {
    for (const [, r] of runs) {
      assert.equal(r.status, 0, r.err + r.out)
      const s = r.json.steps[7]
      assert.equal(s.name, STEP)
      assert.deepEqual([...s.eligible].sort(), [A, B].sort(), JSON.stringify(s))
    }
  })

  for (const i of [0, 1])
    test(`run ${i + 1}: exit 0, no unknown value token; step 8 holds A and runs B, each invocation naming only its own`, () => {
      const [stopWhere, r] = runs[i]
      assert.equal(r.status, 0, `${stopWhere}\n${r.err}${r.out}`)
      assert.doesNotMatch(r.err, /unknown value token/)
      const s = r.json.steps.find((x: any) => x.name === STEP)
      assert.equal(s.n, 8)
      assert.deepEqual(s.held, [A], stopWhere)
      assert.deepEqual(s.run, [B], stopWhere)
      assert.equal(s.run_invocation.filter((inv: string) => names(inv, B)).length, 1, JSON.stringify(s.run_invocation))
      assert.ok(!s.run_invocation.some((inv: string) => names(inv, A)), JSON.stringify(s.run_invocation))
      assert.equal(
        s.held_invocation.filter((inv: string) => names(inv, A)).length,
        1,
        JSON.stringify(s.held_invocation)
      )
      assert.ok(!s.held_invocation.some((inv: string) => names(inv, B)), JSON.stringify(s.held_invocation))
    })
})
