// cr-rnd-005 line 7 — a journey with a system step that names a command and has no screen still appears in its
// product's prototype player, the step listed by its command, and Play skips it. Three halves: the records bridge
// (export.ts), the row the guide draws (player.js stepMeta, a pure function), and what Play walks (play.ts playable).
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { build } from "../lib/prototype/node/export.ts"
import { normalize } from "../lib/prototype/node/config.ts"
import { playable } from "../lib/prototype/node/play.ts"
import { stepMeta } from "../lib/prototype/browser/player.js"

const made: string[] = []
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true })
})

const rows = (): any => ({
  products: [{ id: "grantee-portal", name: "Grantee portal" }],
  screens: [{ id: "gp-home", key: "gp-home", product: "rnd/products/grantee-portal", route: "/gp/home" }],
  personas: [{ id: "applicant", key: "applicant", name: "Applicant", kind: "product-role" }],
  stories: [
    {
      id: "2026-01-10--open-the-portal",
      key: "open-the-portal",
      name: "As an applicant I open the portal",
      screen: "rnd/screens/gp-home",
      journeys: ["rnd/user-journeys/apply-and-route"],
    },
  ],
  journeys: [
    {
      id: "apply-and-route",
      key: "apply-and-route",
      name: "Apply and route",
      products: ["rnd/products/grantee-portal"],
      workflow: "workflows/grant-routing",
      steps: [
        {
          screen: "rnd/screens/gp-home",
          story: "rnd/user-stories/2026-01-10--open-the-portal",
          persona: "rnd/personas/applicant",
        },
        { system: true, command: "commands/grants/route", caption: "Routes the application" },
      ],
    },
  ],
  questions: [],
})
const PB = { "apply-and-route": { key: "apply-and-route", steps: [{}, {}] } }
function config() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "proto-cr-rnd-005-"))
  made.push(ws)
  fs.writeFileSync(path.join(ws, "package.json"), "{}")
  fs.writeFileSync(path.join(ws, "package-lock.json"), "{}")
  const dir = path.join(ws, "proto")
  fs.mkdirSync(dir)
  return normalize({ products: { "rnd/products/grantee-portal": { key: "gp" } }, app: "__nw", registry: "r.js" }, dir)
}

describe("export — a screenless system step is kept, out of scope, with its command", () => {
  test("no error, the journey kept, the step outOfScope and screenless with its command verbatim", () => {
    const r = build(config(), rows(), { playback: PB })
    assert.deepEqual(r.errors, [])
    const j = r.journeys.journeys.find((x: any) => x.key === "apply-and-route")
    assert.ok(j, "the journey is kept")
    assert.equal(j.steps.length, 2)
    const s = j.steps[1]
    assert.equal(s.n, 2)
    assert.equal(s.system, true)
    assert.equal(s.screen, null)
    assert.equal(s.outOfScope, true)
    assert.equal(s.screenless, true)
    assert.equal(s.command, "commands/grants/route")
    assert.equal(s.caption, "Routes the application")
    assert.equal(j.group, "gp", "the screenless step adds no portal")
  })
  test("a step with no screen that is not a system step is still an error", () => {
    const recs = rows()
    recs.journeys[0].steps[1] = { caption: "a person step with no screen" }
    const r = build(config(), recs, { playback: PB })
    assert.ok(
      r.errors.some((e: string) => /step 2: screen \(none\) resolves to no record/.test(e)),
      r.errors.join("\n")
    )
  })
})

describe("the guide's row — stepMeta", () => {
  const byKey: Record<string, any> = { "gp-home": { title: "Home" }, "gp-stub": { title: "Stub", stub: true } }
  const ctx = { screenOf: (k: string) => byKey[k] || null, isStub: (k: string) => !byKey[k] || !!byKey[k].stub }
  test("a screenless step: the system pill, its command where the screen goes, and no pill", () => {
    const m = stepMeta(
      { system: true, screen: null, screenless: true, outOfScope: true, command: "commands/grants/route" },
      ctx
    )
    assert.deepEqual(m, { system: true, where: "commands/grants/route", pill: null })
  })
  test("an out-of-scope step with a screen keeps its out-of-scope pill", () => {
    assert.deepEqual(stepMeta({ screen: "gp-home", outOfScope: true }, ctx), {
      system: false,
      where: "Home",
      pill: "outOfScope",
    })
  })
  test("a step on a stub screen gets the stub pill; a built one none", () => {
    assert.equal(stepMeta({ screen: "gp-stub" }, ctx).pill, "stub")
    assert.deepEqual(stepMeta({ screen: "gp-home", system: true }, ctx), { system: true, where: "Home", pill: null })
    assert.equal(stepMeta({ screen: "unknown" }, ctx).where, "unknown")
  })
  test("journeyView's row takes its pill and its where from stepMeta", () => {
    const src = fs.readFileSync(
      path.join(path.dirname(new URL(import.meta.url).pathname), "..", "lib", "prototype", "browser", "player.js"),
      "utf8"
    )
    const view = src.slice(
      src.indexOf("function journeyView("),
      src.indexOf("\n}\n", src.indexOf("function journeyView("))
    )
    assert.match(view, /stepMeta\(/)
    assert.doesNotMatch(view, /isStub\(s\.screen\)/)
  })
})

describe("Play — a screenless step is not walked", () => {
  test("playable() leaves the screenless step out", () => {
    const r = build(config(), rows(), { playback: PB })
    const j = r.journeys.journeys.find((x: any) => x.key === "apply-and-route")
    assert.deepEqual(
      playable(j, PB["apply-and-route"]).map((p: any) => p.i),
      [0]
    )
  })
})
