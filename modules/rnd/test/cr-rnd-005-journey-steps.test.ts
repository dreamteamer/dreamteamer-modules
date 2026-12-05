// cr-rnd-005 — a journey names the workflow that runs it, a system step names the command that performs it and needs
// no screen. The step rules are three descriptor constraints (a person step needs a screen; a system step needs a
// screen or a command; a command needs `system: true`), proven here through a real `dt check`.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { rndWorkspace, put, run, seedNorthwind, seedJourneys, settle, cleanupAll } from "./helpers/rnd-workspace.ts"

after(() => cleanupAll())

const out = (r: { stdout?: string; stderr?: string }) => `${r.stdout ?? ""}${r.stderr ?? ""}`
// the lines `dt check` prints for one file, up to the next file's header
function linesFor(text: string, file: string): string[] {
  const all = text.split("\n")
  const at = all.findIndex(l => l.includes(file))
  if (at < 0) return []
  const end = all.findIndex((l, i) => i > at && /^\S/.test(l))
  return all.slice(at + 1, end < 0 ? undefined : end)
}
const journey = (key: string, steps: string, extra = "") =>
  `---\nkey: ${key}\nname: ${key}\nproducts:\n  - rnd/products/grantee-portal\n${extra}steps:\n${steps}---\n`

function seeded() {
  const ws = rndWorkspace()
  seedNorthwind(ws)
  seedJourneys(ws)
  settle(ws)
  return ws
}

describe("line 3 — a person step with no screen fails dt check, naming the journey and the step", () => {
  test("the screen rule, and nothing about a command", () => {
    const ws = seeded()
    const file = "data/rnd/user-journeys/probe-person-no-screen.user-journey.md"
    put(ws, file, journey("probe-person-no-screen", "  - screen: rnd/screens/gp-home\n  - caption: a person step with no screen\n"))
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), file)
    assert.ok(lines.length, `no lines for ${file}:\n${out(r)}`)
    assert.ok(lines.some(l => /field steps\.1\b.*required property 'screen'/.test(l)), lines.join("\n"))
    assert.ok(!lines.some(l => /steps\.1\b.*command/.test(l)), lines.join("\n"))
  })
})

describe("line 6 — the other two step rules", () => {
  test("a system step with neither a screen nor a command names both", () => {
    const ws = seeded()
    const file = "data/rnd/user-journeys/probe-system-bare.user-journey.md"
    put(ws, file, journey("probe-system-bare", "  - system: true\n    caption: neither screen nor command\n"))
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), file)
    assert.ok(lines.some(l => /field steps\.0\b.*required property 'screen'/.test(l)), lines.join("\n"))
    assert.ok(lines.some(l => /field steps\.0\b.*required property 'command'/.test(l)), lines.join("\n"))
  })
  test("a command on a step that is not a system step names system", () => {
    const ws = seeded()
    const file = "data/rnd/user-journeys/probe-command-on-person.user-journey.md"
    put(ws, file, journey("probe-command-on-person", "  - screen: rnd/screens/gp-home\n    command: commands/rnd/implement\n"))
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), file)
    assert.ok(lines.some(l => /field steps\.0\b.*required property 'system'/.test(l)), lines.join("\n"))
  })
})

describe("line 5 — rnd without the workflows module compiles, and existing journeys check unchanged", () => {
  test("0 violations after settle, a missing workflow tolerated, the seeded journeys byte-identical", () => {
    const ws = seeded()
    const dir = path.join(ws, "data/rnd/user-journeys")
    const before = Object.fromEntries(fs.readdirSync(dir).map(f => [f, fs.readFileSync(path.join(dir, f), "utf8")]))
    put(
      ws,
      "data/rnd/user-journeys/names-a-workflow.user-journey.md",
      journey("names-a-workflow", "  - screen: rnd/screens/gp-home\n", "workflow: workflows/x\n")
    )
    const c = run(ws, ["compile"])
    assert.equal(c.status, 0, out(c))
    const r = run(ws, ["check"])
    assert.equal(r.status, 0, out(r))
    assert.match(out(r), /✔ 0 violations/)
    for (const [f, text] of Object.entries(before)) assert.equal(fs.readFileSync(path.join(dir, f), "utf8"), text, f)
  })
})
