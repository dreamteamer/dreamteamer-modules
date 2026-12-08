// HELD-OUT (cr-rnd-005-h2-system-string-true): a step whose `system` is the STRING "true", with a command and no
// screen, is not a system step. `dt check` refuses it at steps.<i> (the screen rule, and system not the constant true);
// the export does not treat it as screenless or out of scope — it reports the missing screen and drops the journey, as
// for any person step without a screen. Written by the test writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { seeded, put, run, out, linesFor, journey, journeyFile, exportFrom } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const KEY = "h2-system-string-true"
const FILE = journeyFile(KEY)
const WHERE = `rnd/user-journeys/${KEY}`

describe('held-out h2: system: "true" (a string) with a command and no screen is refused', () => {
  const ws = seeded()
  put(
    ws,
    FILE,
    journey(
      KEY,
      "  - screen: rnd/screens/gp-home\n    story: rnd/user-stories/2026-01-10--open-the-portal\n" +
        '  - system: "true"\n    command: commands/rnd/review\n    caption: the system reviews it\n'
    )
  )

  test("dt check exits non-zero at field steps.1: required property 'screen' and system must be equal to constant", () => {
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), FILE)
    assert.ok(lines.length, `dt check names no line under ${FILE}:\n${out(r)}`)
    assert.ok(
      lines.some(l => /field steps\.1\b/.test(l)),
      `no line at field steps.1:\n${lines.join("\n")}`
    )
    assert.ok(
      lines.some(l => /field steps\.1\b.*required property 'screen'/.test(l)),
      `no steps.1 required-screen line:\n${lines.join("\n")}`
    )
    assert.ok(
      lines.some(l => /steps\.1\.system\b.*must be equal to constant/.test(l)),
      `no steps.1.system 'must be equal to constant' line:\n${lines.join("\n")}`
    )
  })

  test("the export reports the missing screen and drops the journey; nothing screenless or outOfScope", () => {
    const { records, result } = exportFrom(ws, { [KEY]: { key: KEY, steps: [{}, {}] } })
    const row = records.journeys.find((j: any) => j.id === KEY)
    assert.strictEqual(row?.steps?.[1]?.system, "true", `the engine lists step 2 as ${JSON.stringify(row?.steps?.[1])}`)
    assert.ok(
      result.errors.includes(`${WHERE} step 2: screen (none) resolves to no record`),
      `no 'screen (none) resolves to no record' for step 2:\n${result.errors.join("\n")}`
    )
    assert.equal(
      result.journeys.journeys.find((j: any) => j.key === KEY),
      undefined,
      "the journey is kept"
    )
    assert.ok(!result.journeysJs.includes(`"key":"${KEY}"`), "journeys.js carries the journey")
    assert.ok(!result.journeysJs.includes("commands/rnd/review"), "the step's command is exported")
    const screenless = result.journeys.journeys.flatMap((j: any) => j.steps).filter((s: any) => s.screenless)
    assert.deepEqual(screenless, [], "a step is marked screenless")
    assert.ok(
      !result.warnings.some((w: string) => w.startsWith(`${WHERE} step 2`)),
      `a warning exports the step out of scope:\n${result.warnings.join("\n")}`
    )
  })
})
