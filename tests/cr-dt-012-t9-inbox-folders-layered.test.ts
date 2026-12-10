// cr-dt-012 t9 inbox-folders-layered (plan 2, Task 9, h9): INBOX_FOLDERS held only in the user file, and not listed
// in the workspace's dreamteamer.vars — recordings declares it by its env record. The recordings scan
// (`detect.mjs scan`) reads it through the engine's layered reader, the way dt-voice-memos does, so the two readers
// of one key agree: a comma list, a two-line list, a folder whose name holds a space and a leading ~ each give the
// roots the user file names. The meeting-screenshots scan, which carried the same `dt resolve` reader, reads
// INBOX_FOLDERS and FILES_FOLDER the same way. Everything runs in a throwaway workspace and a home of its own under
// DT_TEST_HOME.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "./helpers/workspace.ts"
import { assertTempHome, tempHome } from "./helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv } from "./helpers/layered.ts"

after(cleanup)

describe("cr-dt-012 t9 inbox-folders-layered: the scans read INBOX_FOLDERS from the user file", () => {
  assertTempHome()
  const root = layeredWorkspace(["recordings", "meetings"], { dropVars: ["INBOX_FOLDERS", "FILES_FOLDER"] })
  const base = tempHome("t9-inbox-")
  const roots = ["inbox-a", "inbox b", "inbox-c"].map(n => path.join(base, n))
  for (const r of roots) {
    fs.mkdirSync(path.join(r, "meeting-recordings"), { recursive: true })
    fs.mkdirSync(path.join(r, "meeting-screenshots"), { recursive: true })
  }
  const files = path.join(base, "files")
  fs.mkdirSync(files, { recursive: true })
  const skill = (name: string) => path.join(root, ".dreamteamer", "skills", name, "bin", "detect.mjs")

  const scan = (home: string, script: string) =>
    spawnSync(process.execPath, [script, "scan"], { cwd: root, encoding: "utf8", env: spawnEnv(home) })

  test("the fixture: INBOX_FOLDERS is not a workspace var and not in the workspace .env", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
    assert.ok(!(pkg.dreamteamer.vars ?? []).includes("INBOX_FOLDERS"))
    assert.ok(!/INBOX_FOLDERS/.test(fs.readFileSync(path.join(root, ".env"), "utf8")))
  })

  const shapes: [string, string, string[]][] = [
    ["a comma list", `INBOX_FOLDERS=${roots[0]},${roots[2]}`, [roots[0], roots[2]]],
    ["a two-line list", `INBOX_FOLDERS="${roots[0]}\n${roots[2]}"`, [roots[0], roots[2]]],
    ["a folder whose name holds a space", `INBOX_FOLDERS="${roots[1]}"`, [roots[1]]],
  ]
  for (const [label, line, want] of shapes)
    test(`recordings' scan reads ${label} from the user file`, () => {
      const home = userHome([line, `FILES_FOLDER=${files}`])
      const r = scan(home, skill("ingesting-recordings"))
      assert.equal(r.status, 0, r.stderr + r.stdout)
      const out = JSON.parse(r.stdout)
      assert.deepEqual(
        out.inbox_roots,
        want.map(w => path.join(w, "meeting-recordings"))
      )
    })

  test("recordings' scan expands a leading ~ to the home folder, as dt-voice-memos does", () => {
    const home = userHome(null)
    const under = path.join(home, "Inbox Drive")
    fs.mkdirSync(path.join(under, "meeting-recordings"), { recursive: true })
    fs.mkdirSync(path.join(home, ".config", "dreamteamer"), { recursive: true })
    fs.writeFileSync(path.join(home, ".config", "dreamteamer", "env"), `INBOX_FOLDERS="~/Inbox Drive"\n`)
    const r = scan(home, skill("ingesting-recordings"))
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.deepEqual(JSON.parse(r.stdout).inbox_roots, [path.join(under, "meeting-recordings")])
  })

  test("a key no layer holds: the scan's message names dt env set, not .env and dreamteamer.vars", () => {
    const home = userHome([`FILES_FOLDER=${files}`])
    const r = scan(home, skill("ingesting-recordings"))
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /dt env set INBOX_FOLDERS/, r.stderr)
    assert.doesNotMatch(r.stderr, /dreamteamer\.vars|in \.env/, r.stderr)
  })

  test("the meeting-screenshots scan reads INBOX_FOLDERS and FILES_FOLDER from the user file", () => {
    const home = userHome([`INBOX_FOLDERS="${roots[1]}"`, `FILES_FOLDER=${files}`])
    const r = scan(home, skill("ingesting-meeting-screenshots"))
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.deepEqual(JSON.parse(r.stdout).inbox_roots, [path.join(roots[1], "meeting-screenshots")])
  })
})
