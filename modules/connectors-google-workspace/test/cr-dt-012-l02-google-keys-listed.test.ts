// cr-dt-012 l02-google-keys-listed (acceptance line 2, the real module): with connectors-google-workspace
// installed, `dt env connectors-google-workspace --json` lists every key its package.json names — string entries
// and object entries alike — each with needed, state and source, and never a value.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup, run, MODULES } from "../../../tests/helpers/workspace.ts"
import { layeredWorkspace, userHome, spawnEnv } from "../../../tests/helpers/layered.ts"

after(cleanup)

test("dt env lists every key connectors-google-workspace's package.json names, with needed, state and source", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(MODULES, "connectors-google-workspace", "package.json"), "utf8"))
  const declared: string[] = (pkg.dreamteamer.env ?? []).map((e: string | { name: string }) =>
    typeof e === "string" ? e : e.name
  )
  assert.ok(declared.includes("WORK_CALENDARS") && declared.includes("GOOGLE_CLIENT_SECRET_PATH"))
  const root = layeredWorkspace(["connectors-google-workspace"])
  const secretPath = path.join(root, "never-printed-client.json")
  const home = userHome([
    `WORKSPACE_MCP_CREDENTIALS_DIR=${path.join(root, "creds")}`,
    `GOOGLE_CLIENT_SECRET_PATH=${secretPath}`,
  ])
  const r = run(root, ["env", "connectors-google-workspace", "--json"], spawnEnv(home))
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!r.stdout.includes(secretPath) && !r.stdout.includes(path.join(root, "creds")), "a value was printed")
  const rows: { key: string; module: string; needed: string; state: string; source: string | null }[] = JSON.parse(
    r.stdout
  ).rows
  for (const key of declared) {
    const row = rows.find(x => x.key === key && x.module === "@dreamteamer/connectors-google-workspace")
    assert.ok(row, `${key} is not listed: ${JSON.stringify(rows.map(x => x.key))}`)
    assert.ok(row.needed === "required" || row.needed === "optional", `${key} needed`)
    assert.equal(typeof row.state, "string", `${key} state`)
    assert.ok("source" in row, `${key} source`)
  }
  const creds = rows.find(x => x.key === "WORKSPACE_MCP_CREDENTIALS_DIR")
  assert.equal(creds.source, "user")
  const wc = rows.find(x => x.key === "WORK_CALENDARS")
  assert.equal(wc.state, "missing")
  assert.equal(wc.source, null)
})
