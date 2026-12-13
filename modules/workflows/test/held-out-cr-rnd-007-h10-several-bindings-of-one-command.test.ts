// Held-out cr-rnd-007-h10: a step whose command is bound to its collection several times takes the union of the
// bindings' eligible in set order, run_invocation names exactly run, and an id ready under two bindings is warned
// with both. software-factory's /rnd:review on rnd/change-requests, over four change-request shapes.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { factoryWorkspace, cleanupFactory, SOFTWARE } from "./helpers/factory-workspace.ts"
import { planJson } from "./helpers/cr-rnd-007.ts"
import { run, cleanup } from "../../../tests/helpers/workspace.ts"

after(() => {
  cleanupFactory()
  cleanup()
})

const CR = "rnd/change-requests"
const DEPLOY = "rnd--review--change-requests--deploy"
const TEST = "rnd--review--change-requests--test"

function put(ws: string, rel: string, fields: Record<string, unknown>) {
  const f = path.join(ws, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, `---\n${yaml.dump(fields, { lineWidth: -1 })}---\n`)
}
/** The change-request ids one engine invocation string names (`rnd/change-requests/<id>` tokens). */
const named = (invocation: string) =>
  invocation
    .split(/[\s,]+/)
    .filter(t => t.startsWith(`${CR}/`))
    .map(t => t.slice(CR.length + 1))

describe("held-out h10: several bindings of one command", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let r: ReturnType<typeof planJson>
  let next: any
  const step = (name: string) => r.json.steps.find((s: any) => s.name === name)
  before(() => {
    const ws = factoryWorkspace()
    put(ws, "data/rnd/products/sample-portal.product.md", { name: "Sample portal", status: "building" })
    const day = "2026-11-20"
    const dd = (slug: string, status: string) => {
      put(ws, `data/rnd/design-docs/${day}--${slug}.design-doc.md`, {
        name: slug.replace(/-/g, " "),
        status,
        product: "rnd/products/sample-portal",
        created: `${day}T10:00:00+02:00`,
      })
      return `rnd/design-docs/${day}--${slug}`
    }
    const cr = (key: string, fields: Record<string, unknown>) =>
      put(ws, `data/rnd/change-requests/${key}.change-request.md`, {
        key,
        name: key.replace(/-/g, " "),
        products: ["rnd/products/sample-portal"],
        ...fields,
      })
    cr("cr-a-ready", { status: "suggested", design_docs: [dd("ready-design", "active")] })
    cr("cr-b-drafted", { status: "suggested", design_docs: [dd("drafted-design", "draft")] })
    cr("cr-c-live", { status: "accepted", deployed_on: "2026-12-01T10:00:00+02:00" })
    cr("cr-d-double", {
      status: "accepted",
      deployed_on: "2026-12-01T10:00:00+02:00",
      tested_on: "2026-11-30T10:00:00+02:00",
    })
    put(ws, "data/rnd/tests/sample-portal/cr-d-double-proof.test.md", {
      key: "cr-d-double-proof",
      name: "cr-d-double is proved",
      product: "rnd/products/sample-portal",
      covers: ["rnd/change-requests/cr-d-double"],
      kind: "integration",
      status: "passing",
    })
    for (const c of ["rnd/products", "rnd/design-docs", "rnd/change-requests", "rnd/tests"]) {
      const x = run(ws, ["relations", "rebuild", c])
      if (x.status !== 0) throw new Error(`relations rebuild ${c}: ${x.stderr}${x.stdout}`)
    }
    const n = run(ws, ["next", CR, "--ids", "cr-a-ready,cr-b-drafted,cr-c-live,cr-d-double", "--json"])
    if (n.status !== 0) throw new Error(`dt next ${CR}: ${n.stderr}`)
    next = JSON.parse(n.stdout)
    r = planJson(ws, [SOFTWARE, "--json"])
  })

  test("the seed reaches /rnd:review as measured: a under the base binding, b --design, c --deploy, d --deploy and --test", () => {
    const entries = (Array.isArray(next) ? next : next.commands).filter((e: any) => e.command === "commands/rnd/review")
    const under = (id: string) =>
      entries
        .filter((e: any) => (e.eligible ?? []).includes(id))
        .map((e: any) => String(e.binding).replace(/^command-bindings\//, ""))
        .sort()
    const all = JSON.stringify(entries)
    assert.deepEqual(under("cr-a-ready"), ["rnd--review--change-requests"], all)
    assert.deepEqual(under("cr-b-drafted"), ["rnd--review--change-requests--design"], all)
    assert.deepEqual(under("cr-c-live"), [DEPLOY], all)
    assert.deepEqual(under("cr-d-double"), [DEPLOY, TEST], all)
    // dt next lists the --design binding (cr-b-drafted) before the base one (cr-a-ready): set order is not entry order
    const at = (b: string) => entries.findIndex((e: any) => String(e.binding).replace(/^command-bindings\//, "") === b)
    assert.ok(at("rnd--review--change-requests--design") < at("rnd--review--change-requests"), all)
  })

  test("exit 0", () => {
    assert.equal(r.status, 0, r.err + r.out)
  })

  test("review the change requests: set, eligible and run [cr-a-ready, cr-b-drafted] in set order; held []", () => {
    const s = step("review the change requests")
    assert.deepEqual(s.set, ["cr-a-ready", "cr-b-drafted"])
    assert.deepEqual(s.eligible, ["cr-a-ready", "cr-b-drafted"])
    assert.deepEqual(s.run, s.eligible)
    assert.deepEqual(s.held, [])
  })
  test("review the change requests: two run_invocation strings, one per id", () => {
    const s = step("review the change requests")
    assert.equal(s.run_invocation.length, 2, JSON.stringify(s.run_invocation))
    const a = s.run_invocation.filter((i: string) => named(i).includes("cr-a-ready"))
    const b = s.run_invocation.filter((i: string) => named(i).includes("cr-b-drafted"))
    assert.equal(a.length, 1, JSON.stringify(s.run_invocation))
    assert.equal(b.length, 1, JSON.stringify(s.run_invocation))
    assert.ok(!named(a[0]).includes("cr-b-drafted"), a[0])
    assert.ok(!named(b[0]).includes("cr-a-ready"), b[0])
  })

  test("review the proofs: set, eligible and run [cr-d-double]; one run_invocation string", () => {
    const s = step("review the proofs")
    assert.deepEqual(s.set, ["cr-d-double"])
    assert.deepEqual(s.eligible, ["cr-d-double"])
    assert.deepEqual(s.run, ["cr-d-double"])
    assert.equal(s.run_invocation.length, 1, JSON.stringify(s.run_invocation))
    assert.deepEqual(named(s.run_invocation[0]), ["cr-d-double"])
  })

  test("accept the live changes: set, eligible and run [cr-c-live, cr-d-double]; invocations name exactly those", () => {
    const s = step("accept the live changes")
    assert.deepEqual(s.set, ["cr-c-live", "cr-d-double"])
    assert.deepEqual(s.eligible, ["cr-c-live", "cr-d-double"])
    assert.equal(s.eligible.filter((id: string) => id === "cr-d-double").length, 1)
    assert.deepEqual(s.run, ["cr-c-live", "cr-d-double"])
    const ids = s.run_invocation.flatMap(named)
    assert.deepEqual([...new Set(ids)].sort(), ["cr-c-live", "cr-d-double"], JSON.stringify(s.run_invocation))
  })

  test("warnings: one per step for cr-d-double, each naming both bindings; none names a, b or c", () => {
    const w: string[] = r.json.warnings
    for (const name of ["review the proofs", "accept the live changes"]) {
      const hits = w.filter(x => x.includes(name) && x.includes("cr-d-double"))
      assert.equal(hits.length, 1, `${name}: ${w.join("\n")}`)
      assert.ok(hits[0].includes(DEPLOY) && hits[0].includes(TEST), hits[0])
    }
    for (const id of ["cr-a-ready", "cr-b-drafted", "cr-c-live"])
      assert.ok(!w.some(x => x.includes(id)), `${id}: ${w.join("\n")}`)
  })
})
