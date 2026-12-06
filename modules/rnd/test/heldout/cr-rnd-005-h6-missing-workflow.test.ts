// HELD-OUT (cr-rnd-005-h6-missing-workflow): a journey naming a missing workflow. (a) With rnd alone the reference
// cannot be judged: compile exits 0 and dt check exits 0 with 0 violations (the workflows peer warning allowed).
// (b) With workflows installed beside rnd it is a dangling reference naming the journey's file. Written by the test
// writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import { cleanupAll } from "../helpers/rnd-workspace.ts"
import { seeded, put, run, out, linesFor, journey, journeyFile, settle } from "./lib/cr-rnd-005.ts"

after(() => cleanupAll())

const KEY = "h6-missing-workflow"
const FILE = journeyFile(KEY)
const TEXT = journey(KEY, "  - screen: rnd/screens/gp-home\n", "workflow: workflows/x\n")

describe("held-out h6: a journey naming a missing workflow", () => {
  test("(a) rnd only: compile exits 0; dt check exits 0 with 0 violations", () => {
    const ws = seeded()
    put(ws, FILE, TEXT)
    settle(ws)
    const c = run(ws, ["compile"])
    assert.equal(c.status, 0, out(c))
    const r = run(ws, ["check"])
    assert.equal(r.status, 0, out(r))
    assert.match(out(r), /✔ 0 violations/)
    assert.deepEqual(
      linesFor(out(r), FILE).filter(l => /✖|dangling/.test(l)),
      [],
      `dt check judges the journey:\n${out(r)}`
    )
  })

  test("(b) rnd and workflows: dt check exits non-zero naming the file with 'workflow: dangling reference \"workflows/x\"'", () => {
    const ws = seeded({ workflows: true })
    put(ws, FILE, TEXT)
    settle(ws)
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), FILE)
    assert.ok(lines.length, `dt check names no line under ${FILE}:\n${out(r)}`)
    assert.ok(
      lines.some(l => /workflow: dangling reference "workflows\/x"/.test(l)),
      `no 'workflow: dangling reference "workflows/x"' line:\n${lines.join("\n")}`
    )
  })
})
