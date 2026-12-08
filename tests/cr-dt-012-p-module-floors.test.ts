// PLAN TEST (cr-dt-012 plan 2, Task 7; rnd/tests dreamteamer-modules/cr-dt-012-p-module-floors), and cr-dt-011's
// cr-dt-011-p-engine-floor (rnd/tests dreamteamer-module-recordings). Carried to the release, where the engine that
// carries both requests exists: 0.57.0.
//
// 1. Each package changed for the two requests declares `dreamteamer.engine` ">=0.57.0": the eight plan 2 names, and
//    meetings, whose screenshot scan reads INBOX_FOLDERS through the layered reader (pre-merge review finding
//    meetings-missing-from-floor-list).
// 2. The rule behind the list, so a ninth reader cannot slip past it: every first-party package whose shipped source
//    calls the engine's env exports (layeredEnv, envStatus, setEnv, unsetEnv, readEnvLayer) declares at least 0.57.0.
// 3. recordings and connectors-macos, whose requirements are env records, are refused WHOLE by an engine without the
//    env collection, and the refusal names the range: their packed tarballs compiled by engine 0.54.0, the release
//    alias this repo keeps.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { ROOT, moduleIds, pkgOf, closure, virginWorkspace, installPacked, run, cleanup } from "./helpers/workspace.ts"

after(cleanup)

const RELEASE = "0.57.0"
const CHANGED = [
  "recordings",
  "connectors-macos",
  "connectors-google-workspace",
  "connectors-linkedin",
  "wikis",
  "perspective",
  "proofs",
  "files",
  "meetings",
]
const atLeast = (floor: string | undefined, v: string) => {
  const m = /^>=(\d+)\.(\d+)\.(\d+)$/.exec(floor ?? "")
  if (!m) return false
  const [a, b, c] = v.split(".").map(Number)
  const [x, y, z] = m.slice(1).map(Number)
  return x !== a ? x > a : y !== b ? y > b : z >= c
}

test("cr-dt-012 p-module-floors: each changed package's floor is the release that carries both requests", () => {
  for (const m of CHANGED) assert.equal(pkgOf(m).dreamteamer.engine, `>=${RELEASE}`, `${m}'s dreamteamer.engine`)
})

test("cr-dt-012 p-module-floors: every package whose source calls the engine's env exports needs 0.57.0 or later", () => {
  const CALLS = /\b(layeredEnv|envStatus|setEnv|unsetEnv|readEnvLayer)\b/
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) return ["test", "tests", "dist", "node_modules"].includes(e.name) ? [] : walk(p)
      return /\.(m?ts|m?js)$/.test(e.name) ? [p] : []
    })
  const callers = moduleIds().filter(m =>
    walk(path.join(ROOT, "modules", m)).some(f => CALLS.test(fs.readFileSync(f, "utf8")))
  )
  assert.ok(callers.length >= 5, `the scan found only ${callers.join(", ")}`)
  for (const m of callers)
    assert.ok(
      atLeast(pkgOf(m).dreamteamer.engine, RELEASE),
      `${m} calls the env exports at ${pkgOf(m).dreamteamer.engine}`
    )
})

const OLD = path.join(ROOT, "node_modules", "dreamteamer-0-54")
for (const m of ["recordings", "connectors-macos"]) {
  test(
    `cr-dt-011 p-engine-floor: an engine without env records (0.54.0) refuses ${m} whole, naming the range`,
    {
      skip: !fs.existsSync(OLD) && "the dreamteamer-0-54 alias is not installed",
    },
    () => {
      const root = virginWorkspace(OLD)
      installPacked(root, [...closure(m)])
      const r = run(root, ["compile"], {}, OLD)
      const floor = pkgOf(m).dreamteamer.engine
      assert.equal(floor, `>=${RELEASE}`)
      assert.match(
        r.stdout + r.stderr,
        new RegExp(`module \\S*${m} needs engine "${floor.replace(/[.*+?^${}()|[\]\\]/g, c => "\\" + c)}"`),
        r.stdout + r.stderr
      )
      const items = path.join(root, ".dreamteamer", "env-items")
      assert.ok(!fs.existsSync(items) || !fs.readdirSync(items).length, "an env record compiled despite the refusal")
    }
  )
}
