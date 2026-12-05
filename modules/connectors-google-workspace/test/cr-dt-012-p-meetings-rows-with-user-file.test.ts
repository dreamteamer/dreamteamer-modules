// cr-dt-012 p-meetings-rows-with-user-file: with WORK_CALENDARS held in the user file, `dt setup meetings --input
// calendar=…` is not blocked (the user file is not the shell), appends one row to this workspace's .env — which then
// holds that row alone, the user file's rows never copied in (ENV D16) — and leaves the user file unchanged. With
// the key exported in the process environment it blocks with today's message.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { layeredWorkspace, userHome, spawnEnv, userFileOf } from "../../../tests/helpers/layered.ts"

after(cleanup)

const USER_ROWS = [
  "team@northwind.example | northwind | dana@northwind.example",
  "board@harbor.example | harbor-mutual | sam@harbor.example",
]
const NEW_ROW = "review@harbor.example | harbor-mutual | priya@harbor.example"

test("a row given to dt setup meetings lands alone in this workspace's .env; the user file is unchanged", () => {
  const root = layeredWorkspace(["connectors-google-workspace"])
  const home = userHome([`WORK_CALENDARS="${USER_ROWS.join("\n")}"`])
  const before = fs.readFileSync(userFileOf(home), "utf8")
  const r = run(root, ["setup", "meetings", "--input", `calendar=${NEW_ROW}`, "--no-input"], spawnEnv(home))
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.doesNotMatch(r.stdout + r.stderr, /process environment/)
  assert.match(r.stdout, /add-calendar-rows — wrote \.env \(WORK_CALENDARS\)/)
  const text = fs.readFileSync(path.join(root, ".env"), "utf8")
  const line = text.split("\n").filter(l => l.startsWith("WORK_CALENDARS="))
  assert.deepEqual(line, [`WORK_CALENDARS="${NEW_ROW}"`], text)
  for (const row of USER_ROWS) assert.ok(!text.includes(row), "a user-file row was copied into .env")
  assert.equal(fs.readFileSync(userFileOf(home), "utf8"), before, "the user file is unchanged")
})

test("with WORK_CALENDARS exported in the process environment, the rows action blocks with today's message", () => {
  const root = layeredWorkspace(["connectors-google-workspace"])
  const home = userHome([`WORK_CALENDARS="${USER_ROWS[0]}"`])
  const env = spawnEnv(home, { WORK_CALENDARS: USER_ROWS[1] })
  const r = run(root, ["setup", "meetings", "--input", `calendar=${NEW_ROW}`, "--no-input"], env)
  assert.match(
    r.stdout + r.stderr,
    /WORK_CALENDARS is set in the process environment, which takes precedence over \.env; change it where it is set instead\./
  )
  assert.ok(!/^WORK_CALENDARS=/m.test(fs.readFileSync(path.join(root, ".env"), "utf8")), "nothing was written")
})
