// HELD-OUT (cr-rnd-005-h4-dangling-command): a system step whose command names no command record fails dt check on
// the reference, naming the journey's file, and prints no step-constraint line for that step. Written by the test
// writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { seeded, put, run, out, linesFor, journey, journeyFile } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const KEY = "h4-dangling-command"
const FILE = journeyFile(KEY)

describe("held-out h4: a dangling step command", () => {
  test("dt check exits non-zero, names the file with a dangling reference to commands/nope/none, no constraint line", () => {
    const ws = seeded()
    put(ws, FILE, journey(KEY, "  - system: true\n    command: commands/nope/none\n"))
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), FILE)
    assert.ok(lines.length, `dt check names no line under ${FILE}:\n${out(r)}`)
    assert.ok(
      lines.some(l => /dangling reference "commands\/nope\/none"/.test(l)),
      `no dangling-reference line for commands/nope/none:\n${lines.join("\n")}`
    )
    const constraint = lines.filter(l =>
      /required property '(screen|command|system)'|must be equal to constant|must match "then" schema/.test(l)
    )
    assert.deepEqual(constraint, [], "a step-constraint line is printed for the step")
  })
})
