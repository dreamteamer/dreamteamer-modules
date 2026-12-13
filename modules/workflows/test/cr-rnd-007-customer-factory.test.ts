// cr-rnd-007 lines 10 and 6 on customer-factory: a collection-scope step has no set and runs once, with the range
// invocation when its command takes a range and the engine's otherwise; it waits for one go under its stop or
// `supervised`; `stop_where` on one, or two collection-scope bindings of its command, is refused; and `--record`
// narrows only the steps over that record's collection.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { factoryWorkspace, seedFactory, cleanupFactory, CUSTOMER, RANGE } from "./helpers/factory-workspace.ts"
import { planJson, compile } from "./helpers/cr-rnd-007.ts"
import { cleanup } from "../../../tests/helpers/workspace.ts"

after(() => {
  cleanupFactory()
  cleanup()
})

function planned(ws: string, args: string[] = []) {
  const r = planJson(ws, [CUSTOMER, "--json", "--range", RANGE, ...args])
  assert.equal(r.status, 0, r.err + r.out)
  return r.json
}
function editCustomer(ws: string, fn: (doc: any) => void) {
  const f = path.join(ws, "data", "workflows", "customer-factory.workflow.md")
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(fs.readFileSync(f, "utf8"))!
  const doc: any = yaml.load(m[1])
  fn(doc)
  fs.writeFileSync(f, `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n${m[2]}`)
}

// every engine run happens in `before`: a describe body that throws reports no failure at all
let ws: string
let whole: any
before(() => {
  ws = factoryWorkspace()
  seedFactory(ws)
  whole = planned(ws)
})

describe("cr-rnd-007 line 10: collection-scope steps run once", () => {
  const step = (n: number) => whole.steps[n - 1]

  test("steps 1, 2 and 9 run once with no set; step 9 waits for a go (its stop), 1 and 2 do not", () => {
    for (const n of [1, 2, 9]) {
      assert.equal(step(n).scope, "collection", `step ${n}`)
      assert.equal(step(n).run_once, true, `step ${n}`)
      assert.equal(step(n).set, null, `step ${n}`)
      assert.deepEqual(step(n).held, [], `step ${n}`)
    }
    assert.equal(step(9).held_once, true)
    assert.equal(step(1).held_once, false)
    assert.equal(step(2).held_once, false)
  })
  test("a command whose hint takes a range runs on the run's range; the others run the engine's invocation", () => {
    assert.equal(step(1).invocation, `/fetch-meetings ${RANGE}`)
    assert.equal(step(1).invocation_from, "range")
    assert.equal(step(9).invocation, `/update-engagements ${RANGE}`)
    assert.equal(step(9).invocation_from, "range")
    assert.equal(step(2).invocation, "/fetch-new-recordings meeting-recordings")
    assert.equal(step(2).invocation_from, "engine")
  })
  test("under supervised, every collection-scope step waits for a go", () => {
    const sup = factoryWorkspace()
    editCustomer(sup, doc => {
      doc.mode = "supervised"
    })
    const s = planned(sup)
    for (const n of [1, 2, 9]) assert.equal(s.steps[n - 1].held_once, true, `step ${n}`)
  })
  test("stop_where on a collection-scope step is refused, naming the step (line 14)", () => {
    const copy = factoryWorkspace()
    editCustomer(copy, doc => {
      doc.steps[0].stop_where = '{"name":"x"}'
    })
    const r = planJson(copy, [CUSTOMER, "--json", "--range", RANGE])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(
      r.err,
      /^✖ step 1 \(sync the calendar\) stop_where is set on a collection-scope step, which has no records to match$/m
    )
  })
  test("a second collection-scope binding of /fetch-meetings on meetings is refused, naming step 1 (plan review round 3)", () => {
    const copy = factoryWorkspace()
    const dir = path.join(copy, "modules", "extra-bindings")
    fs.mkdirSync(path.join(dir, "command-bindings"), { recursive: true })
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "extra-bindings", description: "A second sync binding.", dreamteamer: {} })
    )
    fs.writeFileSync(
      path.join(dir, "command-bindings", "fetch-meetings-again--meetings.command-binding.yaml"),
      "command: commands/fetch-meetings\ncollection: collections/meetings\nscope: collection\ndescription: pull the calendar again\n"
    )
    compile(copy)
    const r = planJson(copy, [CUSTOMER, "--json", "--range", RANGE])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(
      r.err,
      /^✖ step 1 \(sync the calendar\) commands\/fetch-meetings has several collection-scope bindings on meetings$/m
    )
    assert.equal(r.out, "")
  })
})

describe("cr-rnd-007 line 6: --record narrows only its own collection's steps", () => {
  test("step 5 lists at least two meetings and step 7 at least one contact (the seed)", () => {
    assert.ok(whole.steps[4].set.length >= 2, JSON.stringify(whole.steps[4].set))
    assert.ok(whole.steps[6].set.length >= 1, JSON.stringify(whole.steps[6].set))
  })
  test("--record meetings/<one of step 5's set>: step 5 is that meeting; other meetings steps ∩ it; the rest unchanged", () => {
    const id = whole.steps[4].set[1]
    const one = planned(ws, ["--record", `meetings/${id}`])
    assert.equal(one.record, `meetings/${id}`)
    assert.deepEqual(one.steps[4].set, [id])
    for (const [i, s] of one.steps.entries()) {
      if (s.collection === "meetings" && s.scope === "record")
        assert.deepEqual(
          s.set,
          whole.steps[i].set.filter((x: string) => x === id),
          `step ${s.n} (${s.name})`
        )
      else assert.deepEqual(s, whole.steps[i], `step ${s.n} (${s.name})`)
    }
  })
  test("--record meetings/no-such-meeting is refused, naming it", () => {
    const r = planJson(ws, [CUSTOMER, "--json", "--range", RANGE, "--record", "meetings/no-such-meeting"])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(r.err, /^✖ meetings\/no-such-meeting does not exist$/m)
  })
})
