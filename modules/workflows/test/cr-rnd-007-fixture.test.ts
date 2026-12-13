// The cr-rnd-007 DealScreen fixture, checked as an instrument before anything measures with it: it compiles and
// checks clean on the real engine, the engine's own `dt next` sees what the design's fixture table says, the broker
// role resolves its contact, the knockout decline carries its finding, every binding is gated exactly on its step's
// `where`, and a scratch git copy runs `dreamteamer` and `dt-workflows` through npx with no registry.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import yaml from "js-yaml"
import { FIXTURE, dealscreenWorkspace, scratchGitCopy, cleanupDealscreen, readWorkflow } from "./helpers/cr-rnd-007.ts"
import { run } from "../../../tests/helpers/workspace.ts"

after(cleanupDealscreen)

const IDS = ["clean", "knockout-decline", "hard-stop", "refer"]
const json = (r: { status: number; stdout: string; stderr: string }) => {
  assert.equal(r.status, 0, r.stderr + r.stdout)
  return JSON.parse(r.stdout)
}

/** A binding's `available_when` with `{_eq: v}` written back as the bare value a workflow `where` uses. */
function bare(f: any): any {
  if (Array.isArray(f)) return f.map(bare)
  if (!f || typeof f !== "object") return f
  const keys = Object.keys(f)
  if (keys.length === 1 && keys[0] === "_eq") return f._eq
  return Object.fromEntries(keys.map(k => [k, bare(f[k])]))
}

describe("the cr-rnd-007 DealScreen fixture", () => {
  // engine work in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let ws: string
  before(() => {
    ws = dealscreenWorkspace()
  })

  test("dt check reports 0 violations", () => {
    const r = run(ws, ["check"])
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /0 violations/)
  })

  test("dt next over the four submissions: only the missing-items request is ready, on hard-stop and refer", () => {
    const entries = json(run(ws, ["next", "dealscreen-loan-submissions", "--ids", IDS.join(","), "--json"])).commands
    const commands = ["intake", "knockout-rules", "document-checks", "memo", "missing-items-request"].map(
      c => `commands/dealscreen/${c}`
    )
    for (const c of commands) {
      const mine = entries.filter((e: any) => e.command === c)
      assert.equal(mine.length, 1, `${c}: one binding`)
      assert.deepEqual(
        mine[0].eligible,
        c.endsWith("missing-items-request") ? ["hard-stop", "refer"] : [],
        `${c} eligible`
      )
    }
  })

  test("roles/broker resolves its contact", () => {
    const role = json(run(ws, ["get", "roles/broker", "--json"]))
    assert.deepEqual(role.contacts, ["contacts/riverside-brokerage-lee"])
    const contact = json(run(ws, ["get", "contacts/riverside-brokerage-lee", "--json"]))
    assert.ok(contact.name)
  })

  test("the knockout decline's findings mirror names its finding", () => {
    const rec = json(run(ws, ["get", "dealscreen-loan-submissions/knockout-decline", "--json"]))
    assert.deepEqual(rec.findings, ["findings/2026-12-12--knockout-decline-ko-01-hard-stop"])
  })

  test("each binding's available_when is its workflow step's where, exactly", () => {
    const wf = readWorkflow(FIXTURE)
    const dir = path.join(FIXTURE, "modules", "dealscreen-fixture", "command-bindings")
    const files = fs.readdirSync(dir)
    assert.equal(files.length, 5)
    for (const f of files) {
      const b: any = yaml.load(fs.readFileSync(path.join(dir, f), "utf8"))
      const step = wf.steps.find((s: any) => s.command === b.command)
      assert.ok(step, `${f}: no step runs ${b.command}`)
      assert.equal(b.scope, "record")
      assert.deepEqual(bare(b.available_when), JSON.parse(step.where), `${f}`)
    }
  })

  test("a scratch git copy runs dreamteamer and dt-workflows through npx, with no registry", () => {
    const copy = scratchGitCopy(ws)
    for (const args of [
      ["--no-install", "dreamteamer", "--version"],
      ["--no-install", "dt-workflows", "list"],
    ]) {
      const r = spawnSync("npx", args, { cwd: copy, encoding: "utf8", timeout: 60_000 })
      assert.equal(r.status, 0, `npx ${args.join(" ")}: ${r.stderr}${r.stdout}`)
    }
  })
})
