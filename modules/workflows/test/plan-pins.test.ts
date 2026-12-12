// The decides pin rule, over a `where` alone, and the shape a `stop_where` must have before it reaches the engine.
// A `where` that pins the field a step decides can never hold an unanswered record, so the plan refuses it; the
// rule is conservative by design (cr-rnd-007 design, "When a where pins the decides field").
import { test, describe } from "node:test"
import assert from "node:assert"
import { pinsField, parseFilter } from "../lib/plan.ts"

describe("pinsField: does a where require the field to be set?", () => {
  const table: [unknown, string, boolean][] = [
    [{ F: "x" }, "F", true],
    [{ F: { _nnull: true } }, "F", true],
    [{ F: { _in: ["a"] } }, "F", true],
    [{ _and: [{ F: "x" }, { G: 1 }] }, "F", true],
    [{ _or: [{ F: "a" }, { F: "b" }] }, "F", true],
    [{ F: { _nnull: false } }, "F", true], // conservative: an exotic spelling of "unset" is refused too
    [{ F: { _null: true } }, "F", false],
    [{ F: { _empty: true } }, "F", false],
    [{ _or: [{ F: "a" }, { G: "b" }] }, "F", false],
    [{ _or: [] }, "F", false],
    [{}, "F", false],
    [{ G: "x" }, "F", false],
  ]
  for (const [where, field, expected] of table)
    test(`${JSON.stringify(where)} ${expected ? "pins" : "leaves free"} ${field}`, () => {
      assert.equal(pinsField(where, field), expected)
    })
})

describe("parseFilter: one JSON filter object, or null", () => {
  for (const raw of ["result: hard-stop", '[{"result":"x"}]', '"x"', "null", "{", "", "1"])
    test(`${JSON.stringify(raw)} is not one filter object`, () => {
      assert.equal(parseFilter(raw), null)
    })
  test('{"result":"x"} is one', () => {
    assert.deepEqual(parseFilter('{"result":"x"}'), { result: "x" })
  })
})
