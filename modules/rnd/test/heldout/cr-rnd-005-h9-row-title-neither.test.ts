// HELD-OUT (cr-rnd-005-h9-row-title-neither): the steps row title, read from the COMPILED rnd/user-journeys descriptor
// and rendered with the engine's own renderDisplay, renders the part that is set, and "" when neither a screen nor a
// command is set (the app then shows its untitled fallback) — never braces, "undefined" or "null". Written by the test
// writer, not the builder.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import YAML from "yaml"
import { rndWorkspace, cleanupAll } from "../helpers/rnd-workspace.ts"
import { engineEntry } from "../../../../tests/helpers/workspace.ts"

after(() => cleanupAll())

const CMD = "commands/dealscreen/intake"
const SCREEN = "rnd/screens/gp-home"

describe("held-out h9: the steps row title", () => {
  test("{} → '', command only → the command, screen only → the screen, both → both; no braces, undefined or null", async () => {
    const ws = rndWorkspace()
    const f = path.join(ws, ".dreamteamer", "collections", "rnd", "user-journeys.collection.yaml")
    const tpl = YAML.parse(fs.readFileSync(f, "utf8")).compiled.fields.steps.item_title
    assert.equal(typeof tpl, "string", `the compiled descriptor has no steps.item_title: ${tpl}`)
    const { renderDisplay } = await import(pathToFileURL(engineEntry()).href)
    assert.equal(typeof renderDisplay, "function", "the engine exports no renderDisplay")
    const cases: [string, Record<string, unknown>][] = [
      ["neither", {}],
      ["command only", { command: CMD }],
      ["screen only", { screen: SCREEN }],
      ["both", { screen: SCREEN, command: CMD }],
    ]
    const got = Object.fromEntries(cases.map(([name, rec]) => [name, renderDisplay(tpl, rec)]))
    for (const [name, v] of Object.entries(got)) {
      assert.equal(typeof v, "string", `${name}: ${v}`)
      for (const bad of ["{{", "}}", "undefined", "null"])
        assert.ok(!v.includes(bad), `${name} renders ${JSON.stringify(v)}, which contains ${bad} (template ${tpl})`)
    }
    assert.strictEqual(got["neither"], "", `{} renders ${JSON.stringify(got["neither"])}`)
    assert.strictEqual(got["command only"], CMD)
    assert.strictEqual(got["screen only"], SCREEN)
    assert.ok(got["both"].includes(SCREEN) && got["both"].includes(CMD), `both renders ${JSON.stringify(got["both"])}`)
  })
})
