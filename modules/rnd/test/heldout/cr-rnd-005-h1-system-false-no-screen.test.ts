// HELD-OUT (cr-rnd-005-h1-system-false-no-screen): a step with `system: false` written out and no screen is a person
// step: `dt check` refuses it on the screen rule (and says nothing about a command), and the export reports the missing
// screen, does not mark the step screenless and drops the journey. Written by the test writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { seeded, put, run, out, linesFor, journey, journeyFile, exportFrom } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const KEY = "h1-system-false"
const FILE = journeyFile(KEY)
const WHERE = `rnd/user-journeys/${KEY}`

describe("held-out h1: system: false with no screen is a person step without a screen", () => {
  const ws = seeded()
  put(
    ws,
    FILE,
    journey(
      KEY,
      "  - screen: rnd/screens/gp-home\n    story: rnd/user-stories/2026-01-10--open-the-portal\n" +
        "  - system: false\n    caption: the officer looks it over\n"
    )
  )

  test("dt check exits non-zero, names the file and steps.1 with required property 'screen', no command line", () => {
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), FILE)
    assert.ok(lines.length, `dt check names no line under ${FILE}:\n${out(r)}`)
    assert.ok(
      lines.some(l => /field steps\.1\b.*required property 'screen'/.test(l)),
      `no steps.1 required-screen line:\n${lines.join("\n")}`
    )
    assert.ok(!lines.some(l => /steps\.1\b.*command/.test(l)), `a steps.1 line names command:\n${lines.join("\n")}`)
  })

  test("the export reports step 2's missing screen, does not mark it screenless, and drops the journey", () => {
    const { records, result } = exportFrom(ws, { [KEY]: { key: KEY, steps: [{}, {}] } })
    const row = records.journeys.find((j: any) => j.id === KEY)
    assert.equal(row?.steps?.[1]?.system, false, `the engine lists step 2 as ${JSON.stringify(row?.steps?.[1])}`)
    assert.ok(
      result.errors.includes(`${WHERE} step 2: screen (none) resolves to no record`),
      `no 'screen (none) resolves to no record' for step 2:\n${result.errors.join("\n")}`
    )
    const kept = result.journeys.journeys.find((j: any) => j.key === KEY)
    assert.equal(kept, undefined, `the journey is kept: ${JSON.stringify(kept)}`)
    assert.ok(!result.journeysJs.includes(`"key":"${KEY}"`), "journeys.js carries the journey")
    const screenless = result.journeys.journeys.flatMap((j: any) => j.steps).filter((s: any) => s.screenless)
    assert.deepEqual(screenless, [], "a step is marked screenless")
  })
})
