// cr-dt-012 p-modules-tests-temp-home: every module test runs under a temporary home. The suite's runner
// (scripts/test.ts) points HOME at one fresh folder per run (DT_TEST_HOME), so a reader that reaches the
// engine's user env file reads a synthetic one, or none; and the helper every such test calls first refuses
// a real home and the shared temporary folder. A line-17 reader (VOICE_MEMOS_FOLDER, held in the workspace
// .env) answers the same with a full user file and with none.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { assertTempHome, accountHome, tempHome, writeUserEnv } from "../../../tests/helpers/tempHome.ts"
import { virginWorkspace, cleanup } from "../../../tests/helpers/workspace.ts"
import { folderSetting } from "../../connectors-macos/lib/folderSetting.ts"

after(cleanup)

/** Run `fn` with HOME (and USERPROFILE, APPDATA) pointed at `home`, then put the run's own back. */
function withHome<T>(home: string, fn: () => T): T {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA }
  process.env.HOME = home
  process.env.USERPROFILE = home
  process.env.APPDATA = path.join(home, "AppData", "Roaming")
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
}

const FULL_USER_FILE = [
  "VOICE_MEMOS_FOLDER=Personal",
  "INBOX_FOLDERS=/nonexistent/user-inbox",
  "TRANSCRIPTION_HOME=/nonexistent/user-transcription",
  'WORK_CALENDARS="team@northwind.example | northwind | dana@northwind.example"',
  "LINKEDIN_USER_AGENT=user-file-agent",
  "FILES_FOLDER=/nonexistent/user-files",
  "",
].join("\n")

test("the run's home is a temporary one, and the helper accepts it", () => {
  const file = assertTempHome()
  assert.ok(file.startsWith(fs.realpathSync(process.env.DT_TEST_HOME!)) || file.startsWith(process.env.DT_TEST_HOME!))
  assert.notEqual(path.resolve(os.homedir()), path.resolve(accountHome()))
})

test("the helper refuses the account's real home and the shared temporary folder", () => {
  const testHome = process.env.DT_TEST_HOME
  assert.throws(() => assertTempHome({ HOME: accountHome(), DT_TEST_HOME: testHome }), /real home/)
  assert.throws(() => assertTempHome({ HOME: os.tmpdir(), DT_TEST_HOME: testHome }), /shared temporary folder/)
  assert.throws(() => assertTempHome({ HOME: tempHome() }), /DT_TEST_HOME is not set/)
})

test("a line-17 reader answers alike with a full user file and with none", () => {
  const root = virginWorkspace()
  fs.appendFileSync(path.join(root, ".env"), "VOICE_MEMOS_FOLDER=Work\n")
  const full = tempHome("full-")
  const empty = tempHome("empty-")
  const withFile = withHome(full, () => {
    writeUserEnv(FULL_USER_FILE)
    return folderSetting({ env: {}, root })
  })
  const withNone = withHome(empty, () => {
    assertTempHome()
    return folderSetting({ env: {}, root })
  })
  assert.equal(withFile, "Work", "the workspace .env is above the user file")
  assert.equal(withNone, "Work")
  assert.ok(fs.existsSync(path.join(full, ".config", "dreamteamer", "env")))
  assert.ok(!fs.existsSync(path.join(empty, ".config", "dreamteamer", "env")))
})

test("no user file is left under the shared temporary folder", () => {
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), ".config", "dreamteamer", "env")))
  assert.ok(!fs.existsSync(path.join(fs.realpathSync(os.tmpdir()), ".config", "dreamteamer", "env")))
})
