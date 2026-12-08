// cr-rnd-005 — a journey names the workflow that runs it, a system step names the command that performs it and needs
// no screen. The step rules are three descriptor constraints (a person step needs a screen; a system step needs a
// screen or a command; a command needs `system: true`), proven here through a real `dt check`.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import {
  rndWorkspace,
  rndWorkflowsWorkspace,
  put,
  run,
  seedNorthwind,
  seedJourneys,
  settle,
  cleanupAll,
} from "./helpers/rnd-workspace.ts"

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
    put(
      ws,
      file,
      journey("probe-person-no-screen", "  - screen: rnd/screens/gp-home\n  - caption: a person step with no screen\n")
    )
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), file)
    assert.ok(lines.length, `no lines for ${file}:\n${out(r)}`)
    assert.ok(
      lines.some(l => /field steps\.1\b.*required property 'screen'/.test(l)),
      lines.join("\n")
    )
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
    assert.ok(
      lines.some(l => /field steps\.0\b.*required property 'screen'/.test(l)),
      lines.join("\n")
    )
    assert.ok(
      lines.some(l => /field steps\.0\b.*required property 'command'/.test(l)),
      lines.join("\n")
    )
  })
  test("a command on a step that is not a system step names system", () => {
    const ws = seeded()
    const file = "data/rnd/user-journeys/probe-command-on-person.user-journey.md"
    put(
      ws,
      file,
      journey("probe-command-on-person", "  - screen: rnd/screens/gp-home\n    command: commands/rnd/implement\n")
    )
    const r = run(ws, ["check"])
    assert.notEqual(r.status, 0, out(r))
    const lines = linesFor(out(r), file)
    assert.ok(
      lines.some(l => /field steps\.0\b.*required property 'system'/.test(l)),
      lines.join("\n")
    )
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

// ── the DealScreen fixture: the worked example, with the workflows module installed ──────────────────────────────
const FIXTURE = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures", "cr-rnd-005-dealscreen")
const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"
const WORKFLOW = "workflows/dealscreen-cre-loan-pre-screen"
const COMMANDS = ["intake", "knockout-rules", "document-checks", "memo", "missing-items-request"].map(
  c => `commands/dealscreen/${c}`
)
let dealscreen: string | null = null
function dealscreenWorkspace() {
  if (dealscreen) return dealscreen
  const ws = rndWorkflowsWorkspace()
  fs.cpSync(FIXTURE, ws, { recursive: true })
  const c = run(ws, ["compile"])
  if (c.status !== 0) throw new Error(`compile failed:\n${out(c)}`)
  settle(ws)
  return (dealscreen = ws)
}
const getJson = (ws: string, ref: string) => {
  const r = run(ws, ["get", ref, "--json"])
  assert.equal(r.status, 0, out(r))
  return JSON.parse(r.stdout)
}

describe("line 1 (module half) — a journey's workflow is a reference to workflows, and it resolves", () => {
  test("the compiled descriptor types workflow as workflows; the fixture journey's workflow resolves", () => {
    const ws = dealscreenWorkspace()
    const d = fs.readFileSync(path.join(ws, ".dreamteamer/collections/rnd/user-journeys.collection.yaml"), "utf8")
    assert.match(d, /\n  workflow:\n    type: workflows\n/)
    const j = getJson(ws, JOURNEY)
    assert.equal(j.workflow, WORKFLOW)
    assert.equal(getJson(ws, j.workflow).name, "DealScreen CRE loan pre-screen")
  })
})

describe("line 2 — the DealScreen journey's system steps name their command, have no screen, and check clean", () => {
  test("no violation on the journey, its workflow or its 5 commands; 5 steps with a command and no screen", () => {
    const ws = dealscreenWorkspace()
    const r = run(ws, ["check"])
    const text = out(r)
    for (const f of [
      "dealscreen-cre-loan-pre-screen.user-journey.md",
      "dealscreen-cre-loan-pre-screen.workflow.md",
      ...COMMANDS.map(c => `${c.split("/").at(-1)}.command.md`),
    ])
      assert.ok(!text.split("\n").some(l => l.startsWith("✖") && l.includes(f)), `${f}:\n${text}`)
    const steps = getJson(ws, JOURNEY).steps
    const screenless = steps.filter((s: any) => s.command && !s.screen)
    assert.equal(screenless.length, 5)
  })
})

describe("line 4 — all 8 DealScreen steps are written in order", () => {
  test("steps 2, 4 and 8 name story, persona and screen; steps 1, 3, 5, 6 and 7 name their command in order", () => {
    const steps = getJson(dealscreenWorkspace(), JOURNEY).steps
    assert.equal(steps.length, 8)
    for (const n of [2, 4, 8]) {
      const s = steps[n - 1]
      assert.ok(s.story && s.persona && s.screen && !s.system && !s.command, `step ${n}: ${JSON.stringify(s)}`)
    }
    assert.deepEqual(
      [1, 3, 5, 6, 7].map(n => steps[n - 1].system === true && steps[n - 1].command),
      COMMANDS
    )
  })
})

describe("line 8 — the workflow lists the journey's 5 commands in its order, with a stop at each person step", () => {
  test("the workflow's step commands equal the journey's; steps 2, 4 and 8 stop and run nothing", () => {
    const ws = dealscreenWorkspace()
    const journey = getJson(ws, JOURNEY).steps
    const flow = getJson(ws, WORKFLOW).steps
    assert.equal(flow.length, journey.length)
    assert.deepEqual(
      flow.filter((s: any) => s.command).map((s: any) => s.command),
      journey.filter((s: any) => s.command).map((s: any) => s.command)
    )
    journey.forEach((s: any, i: number) => {
      if (s.system) assert.equal(flow[i].command, s.command, `step ${i + 1}`)
      else assert.ok(flow[i].stop && !flow[i].command, `step ${i + 1}: ${JSON.stringify(flow[i])}`)
    })
  })
})
