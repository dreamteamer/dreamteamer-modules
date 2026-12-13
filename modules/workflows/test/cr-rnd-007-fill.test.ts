// The range filler swaps only the whole tokens `$from` and `$to`: `$today` and `$now` are the engine's, left as typed.
import { test } from "node:test"
import assert from "node:assert"
import { fill } from "../lib/plan.ts"

const range = { from: "2026-12-01", to: "2026-12-31" }

test("$from and $to are filled; $today is not turned into <to>day", () => {
  assert.equal(fill('{"due":{"_lte":"$today"}}', range), '{"due":{"_lte":"$today"}}')
  assert.equal(
    fill('{"at":{"_gte":"$from","_lte":"$to"},"seen":{"_lte":"$now"}}', range),
    '{"at":{"_gte":"2026-12-01","_lte":"2026-12-31"},"seen":{"_lte":"$now"}}'
  )
})
