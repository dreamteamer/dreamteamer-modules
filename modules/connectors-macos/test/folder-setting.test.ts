// CONNECTORS-MACOS: VOICE_MEMOS_FOLDER is read in ONE place, by the tool itself, and a name that is no folder is
// never silent (cr-modules-025, after Gilad's acceptance; issue "VOICE_MEMOS_FOLDER is read by the step only").
//
// Before this, the step parsed the setting and passed it on as --folder, the doctor read it from the engine's
// environment only, and the tool ignored it: a person who ran `npx dt-voice-memos` by hand got every folder
// copied, a line written with spaces around the `=` was one folder to the step and every folder to the doctor,
// and a setting that named no folder copied nothing, exited 0 and read ready. Everything runs on a temporary
// home against a synthetic store (test/helpers.ts); nothing reads the real store or a helper under the real home.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  fixtureStore,
  landed,
  buildHardenedHelper,
  tool,
  type Sandbox,
} from "./helpers.ts"
import { folderLine, folderSetting } from "../lib/folderSetting.ts"
import { inspect } from "../lib/voiceMemosSetup.ts"

after(cleanupSandboxes)
const STEP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "voice-memos-step.ts")
const step = (sb: Sandbox, args: string[] = [], extra: Record<string, string> = {}) =>
  spawnSync(process.execPath, [STEP, ...args], {
    env: sandboxed({ ...sb.env, ...extra }),
    cwd: sb.dir,
    encoding: "utf8",
    timeout: 180_000,
  })
const lines = (text: string) => text.split("\n").filter(Boolean)
const EVERY = /^voice memos: every Voice Memos folder was read/
const SPACED = "  export VOICE_MEMOS_FOLDER =  Meetings  \n"
const FILE_LINE = "export VOICE_MEMOS_FOLDER=Meetings\n"

describe("one reader for the setting", () => {
  test("a line with spaces around the `=`, `export` in front, quotes or none", () => {
    assert.equal(folderLine("VOICE_MEMOS_FOLDER=Meetings"), "Meetings")
    assert.equal(folderLine(SPACED.trimEnd()), "Meetings")
    assert.equal(folderLine('VOICE_MEMOS_FOLDER = "Team calls"'), "Team calls")
    assert.equal(folderLine("VOICE_MEMOS_FOLDER="), null)
    assert.equal(folderLine("# VOICE_MEMOS_FOLDER=Meetings"), undefined)
    assert.equal(folderLine("OTHER_VOICE_MEMOS_FOLDER=Meetings"), undefined)
  })

  test("the doctor reads the workspace's .env line as the step and the tool do: through the engine", () => {
    const sb = sandbox()
    // cr-dt-012: the line is read by the engine's layered reader, the one parse every reader shares; a line the
    // engine does not read (spaces around the `=`) is no setting for this package either
    fs.writeFileSync(path.join(sb.dir, ".env"), SPACED)
    assert.equal(folderSetting({ env: {}, root: sb.dir }), null)
    fs.writeFileSync(path.join(sb.dir, ".env"), FILE_LINE)
    assert.equal(folderSetting({ env: {}, root: sb.dir }), "Meetings")
    // the doctor's environment (sb.env) does not carry the key; the doctor reads it through the engine as well
    const rows = inspect({ root: sb.dir, env: sandboxed({ ...sb.env }) }, { platform: "darwin" }).checks
    const folder = rows.find(r => r.id === "macos.voice-memos-folder")
    // set (read from the file) reads as one folder; the value itself is never printed (cr-dt-011)
    assert.equal(folder?.detail, "only the folder VOICE_MEMOS_FOLDER names")
  })
})

describe("the tool, run by hand", { skip: macOnly }, () => {
  test("it reads VOICE_MEMOS_FOLDER itself: the process's variable, then the workspace's .env (through the engine)", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    const every = tool(sb, ["--dry-run"])
    assert.equal(every.status, 0, every.stderr)
    assert.match(every.stdout, /3 to copy/)
    assert.match(
      lines(every.stdout).at(-1) ?? "",
      EVERY,
      "with no setting, the closing line says every folder was read"
    )
    const own = tool(sb, ["--dry-run"], { VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(own.status, 0, own.stderr)
    assert.match(own.stdout, /2 to copy/, "the process's VOICE_MEMOS_FOLDER was not honoured")
    assert.doesNotMatch(own.stdout, /every Voice Memos folder/)
    fs.writeFileSync(path.join(sb.dir, ".env"), FILE_LINE)
    const file = tool(sb, ["--dry-run"])
    assert.equal(file.status, 0, file.stderr)
    assert.match(file.stdout, /2 to copy/, "the workspace's VOICE_MEMOS_FOLDER was not honoured")
    assert.doesNotMatch(file.stdout, /every Voice Memos folder/)
    const flag = tool(sb, ["--dry-run", "--folder", "Personal"])
    assert.match(flag.stdout, /1 to copy/, "--folder does not win over the setting")
  })

  test("a setting that names no folder of the store copies nothing, says so, and exits 5", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    fs.writeFileSync(path.join(sb.dir, ".env"), "VOICE_MEMOS_FOLDER=Meetngs # typo\n")
    const r = tool(sb, [])
    assert.equal(r.status, 5, r.stdout + r.stderr)
    assert.match(r.stderr, /no Voice Memos folder is named "Meetngs # typo" \(from VOICE_MEMOS_FOLDER\)/)
    assert.doesNotMatch(r.stdout, /copied|to copy/)
    assert.deepEqual(landed(sb), [])
  })
})

describe("the step and the doctor, when the setting names no folder", { skip: macOnly }, () => {
  test("the step exits 5 and its note says no-folder without the name; the doctor's folder row is blocked, with the fix", () => {
    const sb = sandbox()
    fixtureStore(sb.store)
    buildHardenedHelper(sb.helperDir)
    const r = step(sb, ["--dry-run"], { VOICE_MEMOS_FOLDER: "Nowhere" })
    assert.equal(r.status, 5, r.stdout + r.stderr)
    assert.match(r.stderr, /voice memos: no Voice Memos folder has the name/)
    const note = JSON.parse(fs.readFileSync(sb.lastRun, "utf8"))
    assert.equal(note.outcome, "no-folder")
    assert.equal(note.exit, 5)
    assert.doesNotMatch(JSON.stringify(note), /Nowhere/)
    const rows = inspect({ root: sb.dir, env: sandboxed({ ...sb.env, VOICE_MEMOS_FOLDER: "Nowhere" }) }).checks
    const folder = rows.find(c => c.id === "macos.voice-memos-folder")
    assert.equal(folder?.status, "blocked", JSON.stringify(folder))
    assert.match(folder?.fix ?? "", /VOICE_MEMOS_FOLDER/)
    assert.ok(
      rows.some(c => c.status === "blocked"),
      "the unit would read ready on a run that copied nothing because no folder has the set name"
    )
    // set right, the next run clears it
    const fixed = step(sb, ["--dry-run"], { VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(fixed.status, 0, fixed.stderr)
    const after = inspect({ root: sb.dir, env: sandboxed({ ...sb.env, VOICE_MEMOS_FOLDER: "Meetings" }) }).checks
    assert.equal(after.find(c => c.id === "macos.voice-memos-folder")?.status, "configured")
  })
})
