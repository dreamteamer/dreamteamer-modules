// HELD-OUT (cr-rnd-005-h3-screen-and-command): a system step with both a screen and a command plays its screen. The
// Northwind journey apply-for-a-grant's system step 4 (on bo-review) is given `command: commands/rnd/review`: dt check
// stays clean, the exported step keeps its screen and its command verbatim, is neither screenless nor out of scope,
// and playable() walks it. Written by the test writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { playable } from "../../lib/prototype/node/play.ts"
import { seeded, run, out, exportFrom, SEEDED_PLAYBACK } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const KEY = "apply-for-a-grant"
const WHERE = `rnd/user-journeys/${KEY}`

describe("held-out h3: a system step with a screen and a command plays its screen", () => {
  const ws = seeded()
  const f = path.join(ws, `data/rnd/user-journeys/${KEY}.user-journey.md`)
  const before = fs.readFileSync(f, "utf8")
  const SYS = "  - screen: rnd/screens/bo-review\n    system: true\n    caption: Approving twice is refused\n"
  assert.ok(before.includes(SYS), "the seeded journey's step 4 is not as expected")
  fs.writeFileSync(
    f,
    before.replace(SYS, SYS.replace("    system: true\n", "    system: true\n    command: commands/rnd/review\n"))
  )

  test("dt check reports 0 violations", () => {
    const r = run(ws, ["check"])
    assert.equal(r.status, 0, out(r))
    assert.match(out(r), /✔ 0 violations/)
  })

  test("the exported step: bo-review, command verbatim, system true, no screenless, no outOfScope; playable includes it", () => {
    const { records, result } = exportFrom(ws)
    assert.equal(records.journeys.find((j: any) => j.id === KEY)?.steps?.[3]?.command, "commands/rnd/review")
    const j = result.journeys.journeys.find((x: any) => x.key === KEY)
    assert.ok(j, `the journey is not kept:\n${result.errors.join("\n")}`)
    const s = j.steps[3]
    assert.equal(s.n, 4)
    assert.equal(s.screen, "bo-review")
    assert.equal(s.command, "commands/rnd/review")
    assert.strictEqual(s.system, true)
    assert.ok(!("screenless" in s), `the step has a screenless key: ${JSON.stringify(s)}`)
    assert.ok(!("outOfScope" in s), `the step has an outOfScope key: ${JSON.stringify(s)}`)
    assert.ok(
      playable(j, SEEDED_PLAYBACK[KEY]).some((p: any) => p.i === 3),
      `playable() leaves index 3 out: ${JSON.stringify(playable(j, SEEDED_PLAYBACK[KEY]))}`
    )
    const forStep = (m: string) => m.startsWith(`${WHERE} step 4`)
    assert.deepEqual(result.errors.filter(forStep), [], "an error names step 4")
    assert.deepEqual(result.warnings.filter(forStep), [], "a warning names step 4")
    assert.deepEqual(result.errors, [], "the export failed")
  })
})
