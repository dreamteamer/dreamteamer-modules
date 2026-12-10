// The fix for the cr-rnd-005 test stage's issue "Play lands on a screenless step when no playable step follows it":
// startAt picks where Play starts — forward, then back for a screenless start, else -1 (nothing plays) — and play()
// asks it before it closes the guide, so a journey with nothing to play says so and leaves the guide where it was.
import { test, describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { startAt } from "../lib/prototype/browser/player.js"

const P = { screen: "a" } // a played step
const SL = { screen: null, outOfScope: true, screenless: true, system: true, command: "commands/x/y" }
const OOS = { screen: "b", outOfScope: true } // out of this prototype, but it has a screen

describe("startAt", () => {
  test("a playable step starts where asked", () => assert.equal(startAt([P, SL, P], 2), 2))
  test("a screenless step with a playable one after it starts there", () => assert.equal(startAt([P, SL, SL, P], 1), 3))
  test("a screenless last step with a playable one before it starts there", () =>
    assert.equal(startAt([P, P, SL, SL], 3), 1))
  test("a journey of screenless steps plays nothing", () => assert.equal(startAt([SL, SL, SL], 0), -1))
  test("an out-of-scope step with a screen and nothing after it plays as before", () =>
    assert.equal(startAt([P, OOS], 1), 1))
  test("an out-of-scope step with a screen and a playable one after it still skips forward", () =>
    assert.equal(startAt([OOS, P], 0), 1))
  test("an empty journey plays nothing", () => assert.equal(startAt([], 0), -1))
  test("an index past the end is clamped to the last step", () => assert.equal(startAt([P, P], 9), 1))
})

describe("play() asks startAt before it touches the page", () => {
  const src = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname), "..", "lib", "prototype", "browser", "player.js"),
    "utf8"
  )
  const at = src.indexOf("export async function play(")
  const body = src.slice(at, src.indexOf("\n}\n", at))
  test("startAt comes before closeGuide, and -1 toasts nothingToPlay", () => {
    assert.ok(at >= 0)
    const s = body.indexOf("startAt(")
    assert.ok(s >= 0 && s < body.indexOf("closeGuide()"), "startAt( must come before closeGuide()")
    assert.match(body, /L\("nothingToPlay"\)/)
  })
  test("nothing to play still restores a deep link's pending snapshot", () => {
    const noop = body.slice(body.indexOf("startAt("), body.indexOf("closeGuide()"))
    assert.match(noop, /restoreSnap\(O\.pendingSnap\)/)
  })
})
