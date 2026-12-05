// cr-dt-012 p-calendar-reads-four-rows: WORK_CALENDARS holding three rows in this workspace's .env, and one row added
// by dt env add with no flag, is read as four by the calendar fetch, and dt env counts four. The three rows sit in
// the workspace .env — not the user file — so the add lands beside them whether the key's target is the file that
// holds it (no scope) or this workspace's .env (scope: workspace, cr-dt-012 Task 4): the plan review's acceptance
// line, "a row added by dt env add is read by the calendar fetch as the fourth".
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { layeredWorkspace, userHome, spawnEnv, userFileOf } from "../../../tests/helpers/layered.ts"

after(cleanup)

const ROWS = [
  "team@northwind.example | northwind | dana@northwind.example",
  "board@harbor.example | harbor-mutual | sam@harbor.example",
  "ops@northwind.example | mixed | dana@northwind.example",
]
const FOURTH = "review@harbor.example | harbor-mutual | priya@harbor.example"

test("three rows in this workspace's .env and one added by dt env add: the calendar fetch reads four", () => {
  const root = layeredWorkspace(["connectors-google-workspace"], { env: `WORK_CALENDARS="${ROWS.join("\n")}"\n` })
  const home = userHome(null)
  const added = run(root, ["env", "add", "WORK_CALENDARS", FOURTH], spawnEnv(home))
  assert.equal(added.status, 0, added.stderr + added.stdout)
  assert.match(added.stdout, /this workspace's \.env/)
  assert.ok(!fs.existsSync(userFileOf(home)), "the user file was not written")
  const r = spawnSync(
    process.execPath,
    [path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"), "rows"],
    {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home),
    }
  )
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const rows = JSON.parse(r.stdout)
  assert.equal(rows.length, 4, r.stdout)
  assert.equal(rows[3].account, "priya@harbor.example")
  const listed = run(root, ["env", "--json"], spawnEnv(home))
  assert.equal(listed.status, 0, listed.stderr)
  const row = JSON.parse(listed.stdout).rows.find((x: { key: string }) => x.key === "WORK_CALENDARS")
  assert.equal(row.source, "workspace")
  assert.equal(row.rows, 4, "dt env counts the rows of a key declared input: rows (Task 4)")
})
