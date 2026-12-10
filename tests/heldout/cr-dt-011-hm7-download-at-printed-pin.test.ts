// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h7-download-at-printed-pin).
//
// Runs cr-dt-011-hm7/test_download_at_printed_pin.py (stdlib unittest): each per-file download at the pin its item
// prints, against a local fixture server on 127.0.0.1 serving other bytes, is refused and leaves nothing at the
// model path; matching fixture bytes succeed. Never the network, never a real model. A missing python3 fails.
// Written by the test stage from the record's steps and expected; the builder never read it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"

const HERE = path.join(import.meta.dirname, "cr-dt-011-hm7")

test("cr-dt-011 hm7-download-at-printed-pin: each download takes only the bytes its item pins, and a refusal leaves nothing", () => {
  const r = spawnSync("python3", ["-B", "test_download_at_printed_pin.py"], {
    cwd: HERE,
    encoding: "utf8",
    timeout: 300_000,
  })
  assert.ok(!r.error, `python3 did not start: ${(r.error as any)?.code}`)
  assert.equal(r.status, 0, r.stderr.slice(-4000))
  const ran = /Ran (\d+) tests?/.exec(r.stderr)
  assert.ok(ran && Number(ran[1]) === 5, `expected the five cases to run: ${ran?.[0] ?? r.stderr.slice(-400)}`)
  assert.doesNotMatch(r.stderr, /skipped/i)
})
