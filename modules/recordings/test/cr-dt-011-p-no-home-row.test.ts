// cr-dt-011-p-no-home-row: TRANSCRIPTION_HOME, FILES_FOLDER and INBOX_FOLDERS are items now (one declaration
// per requirement, ESI D8): no recordings setup check names them, the unit asks for none of them as an input
// and writes none of them, and package.json no longer declares them.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { SETUP_UNIT } from "../lib/recordingsSetup.ts"
import { pkgOf } from "../../../tests/helpers/workspace.ts"

const KEYS = ["TRANSCRIPTION_HOME", "FILES_FOLDER", "INBOX_FOLDERS"]
const made: string[] = []
after(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })))
const tmp = (p: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))
  made.push(d)
  return d
}

test("cr-dt-011 p-no-home-row: no check, input or action of the unit names the three keys", () => {
  const root = tmp("dtm-nohome-ws-"),
    home = tmp("dtm-nohome-home-")
  const states = [
    {},
    { TRANSCRIPTION_HOME: home },
    { TRANSCRIPTION_HOME: home, FILES_FOLDER: root, INBOX_FOLDERS: `${root}\n${home}` },
    { FILES_FOLDER: "" },
  ]
  let seen = 0
  for (const env of states) {
    const ctx = { root, env: { PATH: "", HOME: tmp("dtm-nohome-HOME-"), ...env }, receiptDir: path.join(root, ".r") }
    const { checks, actions } = SETUP_UNIT.plan(ctx, {}) as any
    for (const c of checks) {
      seen++
      assert.doesNotMatch(c.id, /home|files|inbox|folder/i, `${c.id} is a check about a key an item now carries`)
      for (const k of KEYS) assert.ok(!JSON.stringify(c).includes(k), `${c.id} names ${k}: ${JSON.stringify(c)}`)
    }
    for (const a of actions) {
      assert.notEqual(a.id, "set-home")
      assert.equal(a.env, undefined, `${a.id} writes .env: the items' keys are the engine's to write`)
    }
  }
  assert.ok(seen >= 20, "the checks were read")
  assert.deepEqual(SETUP_UNIT.inputs, [], "the unit asks for no input: the items carry them")
})

test("cr-dt-011 p-no-home-row: package.json declares none of them in dreamteamer.env or dreamteamer.vars", () => {
  const dt = pkgOf("recordings").dreamteamer
  for (const k of KEYS) {
    assert.ok(!(dt.env ?? []).includes(k), `dreamteamer.env still lists ${k}`)
    assert.ok(!(dt.vars ?? []).includes(k), `dreamteamer.vars still lists ${k}`)
  }
})
