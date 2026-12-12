// `dt-workflows plan` on the cr-rnd-007 DealScreen fixture, on the real engine. Each step's set is `dt list`'s,
// eligible is the union of the engine's `dt next` lists for every binding of the step's command, held is what the
// step's stop (or `supervised`) holds, run is the rest, and both invocation lists are the engine's own strings.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { dealscreenWorkspace, editWorkflow, planJson, compile, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"
import { run } from "../../../tests/helpers/workspace.ts"

after(cleanupDealscreen)

const WF = "workflows/dealscreen-cre-loan-pre-screen"
const ALL = ["clean", "hard-stop", "knockout-decline", "refer"]
const STEP7 = "commands/dealscreen/missing-items-request"

/** Does an engine invocation string name this record id (as `<collection>/<id>` or a bare id)? */
const names = (invocation: string, id: string) => new RegExp(`(^|[\\s,/])${id}($|[\\s,])`).test(invocation)

function planned(ws: string, args: string[] = []) {
  const r = planJson(ws, [WF, "--json", ...args])
  assert.equal(r.status, 0, r.err + r.out)
  return r.json
}

describe("cr-rnd-007 line 3: conditional stops, and supervised", () => {
  const ws = dealscreenWorkspace()
  const plan = planned(ws)
  const step = (n: number) => plan.steps.find((s: any) => s.n === n)

  test("the header: workflow, draft, gated; eight steps over the case collection", () => {
    assert.equal(plan.workflow, WF)
    assert.equal(plan.status, "draft")
    assert.equal(plan.mode, "gated")
    assert.equal(plan.steps.length, 8)
    for (const s of plan.steps) assert.equal(s.collection, "dealscreen-loan-submissions")
    assert.equal(step(1).scope, "record")
  })

  test("step 4 holds the drafted decline", () => {
    assert.deepEqual(step(4).set, ["knockout-decline"])
    assert.deepEqual(step(4).held, ["knockout-decline"])
  })

  test("step 7 holds the hard stop and runs the refer, each by an engine invocation naming only its own", () => {
    const s = step(7)
    assert.deepEqual(s.eligible, ["hard-stop", "refer"])
    assert.deepEqual(s.held, ["hard-stop"])
    assert.deepEqual(s.run, ["refer"])
    assert.equal(s.run_invocation.length, 1)
    assert.ok(names(s.run_invocation[0], "refer") && !names(s.run_invocation[0], "hard-stop"), s.run_invocation[0])
    assert.equal(s.held_invocation.length, 1)
    assert.ok(names(s.held_invocation[0], "hard-stop") && !names(s.held_invocation[0], "refer"), s.held_invocation[0])
  })

  test("step 8 holds every memo", () => {
    assert.deepEqual(step(8).held, ["hard-stop", "refer"])
  })

  test("under supervised every command step holds its whole eligible set and runs nothing", () => {
    const sup = dealscreenWorkspace()
    editWorkflow(sup, doc => {
      doc.mode = "supervised"
    })
    const p = planned(sup)
    assert.equal(p.mode, "supervised")
    for (const s of p.steps.filter((s: any) => s.command)) {
      assert.deepEqual(s.held, s.eligible, `step ${s.n}`)
      assert.deepEqual(s.run, [], `step ${s.n}`)
      assert.deepEqual(s.run_invocation, [], `step ${s.n}`)
    }
    assert.deepEqual(p.steps[6].held, ["hard-stop", "refer"])
  })

  test("a partial go asks the engine for the named ids: one invocation naming hard-stop and no other", () => {
    const r = run(ws, ["next", "dealscreen-loan-submissions", "--ids", "hard-stop", "--json"])
    assert.equal(r.status, 0, r.stderr)
    const invocations = [
      ...new Set(
        JSON.parse(r.stdout)
          .commands.filter((e: any) => e.command === STEP7)
          .map((e: any) => e.invocation)
          .filter(Boolean)
      ),
    ] as string[]
    assert.equal(invocations.length, 1)
    assert.ok(names(invocations[0], "hard-stop"))
    for (const other of ["clean", "knockout-decline", "refer"]) assert.ok(!names(invocations[0], other))
  })
})

describe("cr-rnd-007 plan CLI flags", () => {
  const ws = dealscreenWorkspace()

  test("--from-step 7 plans steps 7 and 8, keeping their numbers", () => {
    assert.deepEqual(
      planned(ws, ["--from-step", "7"]).steps.map((s: any) => s.n),
      [7, 8]
    )
  })
  for (const [args, named] of [
    [["--from-step", "9"], /--from-step/],
    [["--from-step", "0"], /--from-step/],
    [["--from-step", "-1"], /--from-step/],
    [["--from-step", "2.5"], /--from-step/],
    [["2026-12-01..2026-12-14"], /2026-12-01\.\.2026-12-14/],
  ] as [string[], RegExp][]) {
    test(`${args.join(" ")} is a usage error: exit 2 naming it`, () => {
      const r = planJson(ws, [WF, "--json", ...args])
      assert.equal(r.status, 2, r.err + r.out)
      assert.match(r.err, named)
    })
  }
  test("--range takes the range: a malformed one is a usage error", () => {
    const r = planJson(ws, [WF, "--range", "next week"])
    assert.equal(r.status, 2, r.err + r.out)
    assert.match(r.err, /--range/)
  })
  test("the text form's header line", () => {
    const r = planJson(ws, [WF])
    assert.equal(r.status, 0, r.err)
    assert.equal(r.out.split("\n")[0], "workflows/dealscreen-cre-loan-pre-screen (draft, gated)")
  })
  test("an unknown workflow is refused: exit 1 naming it", () => {
    const r = planJson(ws, ["workflows/no-such-flow", "--json"])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(r.err, /^✖ .*workflows\/no-such-flow/m)
  })
  test("a retired workflow is refused: exit 1 naming it", () => {
    const ret = dealscreenWorkspace()
    editWorkflow(ret, doc => {
      doc.status = "retired"
    })
    const r = planJson(ret, [WF, "--json"])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(r.err, /^✖ workflows\/dealscreen-cre-loan-pre-screen is retired$/m)
  })
})

describe("cr-rnd-007 line 2b: DealScreen's current workflow is gated", () => {
  /** The sample's workflow as it stands: the same eight names, commands and collection, stops on 2, 4 and 8. */
  function current(ws: string) {
    editWorkflow(ws, doc => {
      delete doc.mode
      for (const s of doc.steps) {
        for (const k of ["where", "stop_where", "decides", "approver"]) delete s[k]
        if (s.command) delete s.stop
      }
    })
  }

  test("steps 2, 4 and 8 hold all four; no command step holds; step 7 runs hard-stop and refer", () => {
    const ws = dealscreenWorkspace()
    current(ws)
    const p = planned(ws)
    assert.equal(p.mode, "gated")
    for (const n of [2, 4, 8]) assert.deepEqual(p.steps[n - 1].held, ALL, `step ${n}`)
    for (const s of p.steps.filter((s: any) => s.command)) assert.deepEqual(s.held, [], `step ${s.n}`)
    assert.deepEqual(p.steps[6].run, ["hard-stop", "refer"])
    for (const n of [1, 3, 5, 6]) assert.deepEqual(p.steps[n - 1].eligible, [], `step ${n}`)
  })

  test("with the five bindings removed: every command step's set is the collection, and nothing is eligible", () => {
    const ws = dealscreenWorkspace()
    current(ws)
    const dir = path.join(ws, "modules", "dealscreen-fixture", "command-bindings")
    fs.rmSync(dir, { recursive: true, force: true })
    compile(ws)
    const p = planned(ws)
    for (const s of p.steps.filter((s: any) => s.command)) {
      assert.deepEqual(s.set, ALL, `step ${s.n}`)
      for (const k of ["eligible", "held", "run", "run_invocation", "held_invocation"])
        assert.deepEqual(s[k], [], `step ${s.n} ${k}`)
    }
  })
})

describe("cr-rnd-007 plan: a command bound at both scopes is refused (plan review round 3, fix-pass-refusals-have-no-test)", () => {
  test("a second intake binding at collection scope: exit 1 naming step 1 and the command", () => {
    const ws = dealscreenWorkspace()
    fs.writeFileSync(
      path.join(
        ws,
        "modules",
        "dealscreen-fixture",
        "command-bindings",
        "dealscreen--intake-all--dealscreen-loan-submissions.command-binding.yaml"
      ),
      "command: commands/dealscreen/intake\ncollection: collections/dealscreen-loan-submissions\nscope: collection\ndescription: take in every new packet\n"
    )
    compile(ws)
    const r = planJson(ws, [WF, "--json"])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(
      r.err,
      /^✖ step 1 \(intake\) commands\/dealscreen\/intake is bound to dealscreen-loan-submissions at both record and collection scope$/m
    )
    assert.equal(r.out, "")
  })
})
