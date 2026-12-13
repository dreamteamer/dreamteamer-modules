// `dt-workflows plan` on the cr-rnd-007 DealScreen fixture, on the real engine. Each step's set is `dt list`'s,
// eligible is the union of the engine's `dt next` lists for every binding of the step's command, held is what the
// step's stop (or `supervised`) holds, run is the rest, and both invocation lists are the engine's own strings.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import {
  dealscreenWorkspace,
  editWorkflow,
  editJourney,
  planJson,
  compile,
  cleanupDealscreen,
} from "./helpers/cr-rnd-007.ts"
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
  // engine work in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let ws: string
  let plan: any
  before(() => {
    ws = dealscreenWorkspace()
    plan = planned(ws)
  })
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
  let ws: string
  before(() => {
    ws = dealscreenWorkspace()
  })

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

describe("cr-rnd-007 line 14: a stop_where that is not one filter object, or names what the collection lacks", () => {
  const refused: [string, RegExp][] = [
    [
      '{"reslt":"hard-stop"}',
      /^✖ step 7 \(missing items request\) stop_where names reslt, which collections\/dealscreen-loan-submissions does not have$/m,
    ],
    [
      '{"result":{"_eqq":"hard-stop"}}',
      /^✖ step 7 \(missing items request\) stop_where uses _eqq, which is not a filter operator$/m,
    ],
    [
      '{"missing_requested":{"_gte":"$yesterday"}}',
      /^✖ step 7 \(missing items request\) stop_where uses \$yesterday, which is not a filter token$/m,
    ],
    [
      '{"_and":[{"result":"hard-stop"},{"_or":[{"reslt":"x"}]}]}',
      /^✖ step 7 \(missing items request\) stop_where names reslt, which collections\/dealscreen-loan-submissions does not have$/m,
    ],
    ["result: hard-stop", /^✖ step 7 \(missing items request\) stop_where is not one JSON filter object$/m],
    ['[{"result":"hard-stop"}]', /^✖ step 7 \(missing items request\) stop_where is not one JSON filter object$/m],
    ['"x"', /^✖ step 7 \(missing items request\) stop_where is not one JSON filter object$/m],
    ['{"result":"hard-stop"', /^✖ step 7 \(missing items request\) stop_where is not one JSON filter object$/m],
  ]
  for (const [stopWhere, named] of refused)
    test(`stop_where ${stopWhere}: exit 1 naming step 7, nothing listed`, () => {
      const ws = dealscreenWorkspace()
      editWorkflow(ws, doc => {
        doc.steps[6].stop_where = stopWhere
      })
      const r = planJson(ws, [WF, "--json", "--from-step", "8"]) // the checks run over every step, whatever is listed
      assert.equal(r.status, 1, r.err + r.out)
      assert.match(r.err, named)
      assert.equal(r.out, "")
    })
  for (const stopWhere of ['{"result":"hard-stop"}', '{"created":{"_gte":"$from"}}'])
    test(`stop_where ${stopWhere} plans`, () => {
      const ws = dealscreenWorkspace()
      editWorkflow(ws, doc => {
        doc.steps[6].stop_where = stopWhere
      })
      planned(ws)
    })
})

describe("cr-rnd-007 line 13 and the pin rule: what a decides step may decide", () => {
  for (const [field, n] of [
    ["decline_reason", 4],
    ["nope", 4],
  ] as [string, number][])
    test(`step ${n} deciding ${field}: exit 1 naming the step and the field`, () => {
      const ws = dealscreenWorkspace()
      editWorkflow(ws, doc => {
        doc.steps[n - 1].decides = field
      })
      const r = planJson(ws, [WF, "--json"])
      assert.equal(r.status, 1, r.err + r.out)
      assert.match(
        r.err,
        new RegExp(
          `^✖ step 4 \\(decline approval\\) decides ${field}, which is not an enum field of collections/dealscreen-loan-submissions$`,
          "m"
        )
      )
    })
  test("step 2 deciding intake, which its where pins: exit 1 naming step 2 and intake, with the _null form", () => {
    const ws = dealscreenWorkspace()
    editWorkflow(ws, doc => {
      doc.steps[1].decides = "intake"
    })
    const r = planJson(ws, [WF, "--json"])
    assert.equal(r.status, 1, r.err + r.out)
    assert.match(
      r.err,
      /^✖ step 2 \(intake review\) decides intake, which its where pins: it can never hold a record — use \{"intake":\{"_null":true\}\} to restate "not answered yet"$/m
    )
  })
  test("the fixture's step 8 (decision _null in its where) plans, with the field's choices", () => {
    const ws = dealscreenWorkspace()
    const p = planned(ws)
    assert.deepEqual(p.steps[7].decides, { field: "decision", choices: ["pursue", "decline"] })
    assert.deepEqual(p.steps[3].decides, { field: "decline", choices: ["approved", "overridden"] })
  })
})

const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"

describe("cr-rnd-007 line 4: from a journey, aligned, with each stop's approver, holders and persona", () => {
  let r: ReturnType<typeof planJson>
  let p: any
  before(() => {
    r = planJson(dealscreenWorkspace(), [JOURNEY, "--json"])
    p = r.json
  })

  test("plans from the journey: 8 ↔ 8 aligned", () => {
    assert.equal(r.status, 0, r.err + r.out)
    assert.equal(p.workflow, WF)
    assert.equal(p.journey, JOURNEY)
    assert.deepEqual(p.aligned, { journey: 8, workflow: 8 })
  })
  test("step 2's approver is the broker, held by the broker contact", () => {
    assert.deepEqual(p.steps[1].approver, {
      ref: "roles/broker",
      name: "Broker",
      holders: [{ ref: "contacts/riverside-brokerage-lee", name: "Riverside Brokerage Lee" }],
    })
  })
  test("steps 4, 7 and 8 are the credit team's, which has no holder", () => {
    for (const n of [4, 7, 8])
      assert.deepEqual(p.steps[n - 1].approver, { ref: "roles/credit-team", name: "Credit team", holders: [] })
  })
  test("persona on the person steps 2, 4 and 8 is the journey's; step 7, a system step, has none", () => {
    assert.equal(p.steps[1].persona, "rnd/personas/broker")
    assert.equal(p.steps[3].persona, "rnd/personas/credit-team")
    assert.equal(p.steps[7].persona, "rnd/personas/credit-team")
    assert.equal(p.steps[6].persona, null)
    assert.equal(p.steps[7].caption, "The credit team records pursue or decline")
    assert.equal(p.steps[1].story, "rnd/user-stories/2026-12-05--confirm-prefilled-intake")
  })
  test("a decides step holds only its unanswered records: step 2 holds clean alone", () => {
    assert.deepEqual(p.steps[1].held, ["clean"])
    assert.deepEqual(p.steps[1].set, ["clean"])
  })
  test("the text form's header names the journey and the alignment", () => {
    const t = planJson(dealscreenWorkspace(), [JOURNEY])
    assert.equal(t.status, 0, t.err)
    assert.equal(
      t.out.split("\n")[0],
      "workflows/dealscreen-cre-loan-pre-screen (draft, gated) ← rnd/user-journeys/dealscreen-cre-loan-pre-screen: 8 ↔ 8 steps aligned"
    )
  })

  const misaligned: [string, (doc: any) => void, RegExp][] = [
    [
      "no workflow",
      doc => {
        delete doc.workflow
      },
      /^✖ rnd\/user-journeys\/dealscreen-cre-loan-pre-screen names no workflow$/m,
    ],
    [
      "seven steps",
      doc => {
        doc.steps.pop()
      },
      /^✖ rnd\/user-journeys\/dealscreen-cre-loan-pre-screen has 7 steps ↔ workflows\/dealscreen-cre-loan-pre-screen has 8$/m,
    ],
    [
      "step 3 naming the memo command",
      doc => {
        doc.steps[2].command = "commands/dealscreen/memo"
      },
      /^✖ journey step 3 \(system, commands\/dealscreen\/memo\) ↔ workflow step 3 \(knockout rules\): names commands\/dealscreen\/memo, the workflow step names commands\/dealscreen\/knockout-rules$/m,
    ],
    [
      "step 6 a person step on a screen",
      doc => {
        doc.steps[5] = { screen: "rnd/screens/dealscreen-screening-memo", persona: "rnd/personas/underwriter" }
      },
      /^✖ journey step 6 \(person, rnd\/screens\/dealscreen-screening-memo\) ↔ workflow step 6 \(memo\): a person step needs a stop$/m,
    ],
  ]
  for (const [what, edit, named] of misaligned)
    test(`a journey with ${what} is refused, naming both sides`, () => {
      const copy = dealscreenWorkspace()
      editJourney(copy, edit)
      const m = planJson(copy, [JOURNEY, "--json"])
      assert.equal(m.status, 1, m.err + m.out)
      assert.match(m.err, named)
      assert.equal(m.out, "")
    })

  test("an approver naming a role that does not exist is refused, naming the step and the role (plan review round 3)", () => {
    const copy = dealscreenWorkspace()
    editWorkflow(copy, doc => {
      doc.steps[3].approver = "roles/nope"
    })
    const m = planJson(copy, [WF, "--json"])
    assert.equal(m.status, 1, m.err + m.out)
    assert.match(m.err, /^✖ step 4 \(decline approval\) approver roles\/nope does not exist$/m)
    assert.doesNotMatch(m.err, /\n\s+at /) // no stack trace
  })
  test("an approver on a step that never holds a record is a warning", () => {
    const copy = dealscreenWorkspace()
    editWorkflow(copy, doc => {
      doc.steps[0].approver = "roles/broker"
    })
    const w = planned(copy)
    assert.ok(w.warnings.includes("step 1 (intake) has an approver but never holds a record"), w.warnings.join("\n"))
  })
})

describe("cr-rnd-007 line 11: a held record's linked findings", () => {
  test("step 4 lists the knockout decline's finding by name; a held record with none lists []", () => {
    const p = planned(dealscreenWorkspace())
    assert.deepEqual(p.steps[3].linked, {
      "knockout-decline": [
        {
          field: "findings",
          ref: "findings/2026-12-12--knockout-decline-ko-01-hard-stop",
          name: "Knockout decline · KO-01 · hard-stop",
        },
      ],
    })
    assert.deepEqual(p.steps[6].linked, { "hard-stop": [] })
  })
})

describe("--record narrows its own collection's steps to that record", () => {
  let ws: string
  before(() => {
    ws = dealscreenWorkspace()
  })
  test("--record dealscreen-loan-submissions/refer: every step's set is its own set ∩ [refer]", () => {
    const whole = planned(ws)
    const one = planned(ws, ["--record", "dealscreen-loan-submissions/refer"])
    assert.equal(one.record, "dealscreen-loan-submissions/refer")
    for (const [i, s] of one.steps.entries())
      assert.deepEqual(
        s.set,
        whole.steps[i].set.filter((id: string) => id === "refer"),
        `step ${s.n}`
      )
    assert.deepEqual(one.steps[6].run, ["refer"])
    assert.deepEqual(one.steps[6].held, [])
  })
  test("--record naming no record is refused", () => {
    for (const ref of ["dealscreen-loan-submissions/no-such-case", "nowhere/at-all"]) {
      const r = planJson(ws, [WF, "--json", "--record", ref])
      assert.equal(r.status, 1, r.err + r.out)
      assert.match(r.err, new RegExp(`^✖ ${ref} does not exist$`, "m"))
    }
  })
})
