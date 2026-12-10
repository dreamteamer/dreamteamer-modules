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
  landed,
  syntheticStore,
  workspaceIn,
  buildLogicVariant,
  sha256,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import { folderLine, folderSetting } from "../lib/folderSetting.ts"
import {
  chosenFolder,
  describeFolder,
  folderMismatch,
  helperFolderArgs,
  validFolderName,
} from "../lib/voiceMemos/folder.ts"
import { inspect } from "../lib/voiceMemosSetup.ts"
import { main } from "../bin/voice-memos-step.ts"
import { run } from "../bin/dt-voice-memos.ts"
import { layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"

after(cleanupSandboxes)
const lines = (text: string) => text.split("\n").filter(Boolean)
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

  test("the doctor reads the workspace's .env line as the step does: through the engine", () => {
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
    // 0.4.0's row names the folder as the setting chose it (spec 23.4): "(default)" only when the line is unset
    assert.equal(folder?.detail, "Meetings (not read yet)")
  })
})

describe("line 9: the setting's three values (amendment A, spec 23.1)", () => {
  test("line 9: unset, empty or spaces is Meetings; * (quoted or not, spaces trimmed) is every folder; any other text is that name, trimmed", () => {
    const of = (line: string | null) => {
      const sb = sandbox()
      if (line !== null) fs.writeFileSync(path.join(sb.dir, ".env"), `${line}\n`)
      return chosenFolder({ env: {}, root: sb.dir })
    }
    assert.equal(of(null), "Meetings")
    assert.equal(of("VOICE_MEMOS_FOLDER="), "Meetings")
    assert.equal(of("VOICE_MEMOS_FOLDER=   "), "Meetings")
    assert.equal(of('VOICE_MEMOS_FOLDER=""'), "Meetings")
    assert.equal(of("VOICE_MEMOS_FOLDER=Personal"), "Personal")
    assert.equal(of('VOICE_MEMOS_FOLDER="*"'), "*")
    assert.equal(of("VOICE_MEMOS_FOLDER='*'"), "*")
    assert.equal(of("VOICE_MEMOS_FOLDER=* "), "*")
    assert.equal(of('VOICE_MEMOS_FOLDER=" Meetings "'), "Meetings")
    assert.equal(of('VOICE_MEMOS_FOLDER="Team calls"'), "Team calls")
    // the process's own variable first
    assert.equal(chosenFolder({ env: { VOICE_MEMOS_FOLDER: " * " }, root: null }), "*")
  })

  test("line 9: * goes to the helper as --all-folders, never as a name; a name as --folder <name>", () => {
    assert.deepEqual(helperFolderArgs("*"), ["--all-folders"])
    assert.deepEqual(helperFolderArgs("Meetings"), ["--folder", "Meetings"])
    assert.deepEqual(helperFolderArgs("Personal"), ["--folder", "Personal"])
    assert.equal(describeFolder("*"), "every folder")
    assert.equal(describeFolder("Personal"), "Personal")
  })

  test("line 9: a name the helper takes is 1 to 255 characters with no control character", () => {
    assert.ok(validFolderName("Meetings") && validFolderName("*") && validFolderName("é".repeat(255)))
    for (const bad of ["", "x".repeat(256), "Meet\u0007ings", "a\nb", "\u0085x"]) assert.ok(!validFolderName(bad), bad)
  })

  test("line 26: the mismatch line names both folders and auto on, and is null when they agree", () => {
    assert.equal(
      folderMismatch("Meetings", "*"),
      "automatic intake reads Meetings; .env says every folder: npx dt-voice-memos auto on, to change it"
    )
    assert.equal(folderMismatch("Café".normalize("NFD"), "Café".normalize("NFC")), null)
    assert.equal(folderMismatch(null, "*"), null)
  })
})

describe("the command, run by hand", { skip: macOnly }, () => {
  // Release 1's bash tool read the setting itself; 0.4.0's node command (cr-modules-020 Task 5) is the step, so it
  // reads it in the same one place: the process's variable, then the workspace's .env. `--folder` is gone.
  const byHand = async (
    sb: ReturnType<typeof sandbox>,
    ws: string,
    argv: string[],
    extra: Record<string, string> = {}
  ) => {
    const env = sandboxed({ ...sb.env, ...extra })
    const helper = layout(sb.home).helper
    let out = ""
    let err = ""
    const code = await run(argv, {
      platform: "darwin",
      env,
      home: sb.home,
      cwd: ws,
      out: { write: (c: unknown) => ((out += String(c)), true) },
      err: { write: (c: unknown) => ((err += String(c)), true) },
      launcher: directLauncher({ program: buildLogicVariant(), home: sb.home, env }),
      pinned: sha256(helper),
    })
    return { code, out, err }
  }
  const handMac = () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const helper = layout(sb.home).helper
    fs.mkdirSync(path.dirname(helper), { recursive: true })
    fs.writeFileSync(helper, "a stand-in for the placed helper\n", { mode: 0o755 })
    return { sb, ws }
  }

  test("it reads VOICE_MEMOS_FOLDER itself: the process's variable, then the workspace's .env (through the engine)", async () => {
    const { sb, ws } = handMac()
    const unset = await byHand(sb, ws, ["--dry-run"])
    assert.equal(unset.code, 0, unset.err)
    assert.match(unset.out, / · folder: Meetings · /, "with no setting, the command reads Meetings")
    const own = await byHand(sb, ws, ["--dry-run"], { VOICE_MEMOS_FOLDER: "Personal" })
    assert.equal(own.code, 0, own.err)
    assert.match(own.out, / · folder: Personal · /, "the process's VOICE_MEMOS_FOLDER was not honoured")
    fs.writeFileSync(path.join(ws, ".env"), 'export VOICE_MEMOS_FOLDER=" Personal "\n')
    const file = await byHand(sb, ws, ["--dry-run"])
    assert.equal(file.code, 0, file.err)
    assert.match(file.out, / · folder: Personal · /, "the workspace's VOICE_MEMOS_FOLDER was not honoured")
    const flag = await byHand(sb, ws, ["--dry-run", "--folder", "Meetings"])
    assert.equal(flag.code, 2, "--folder is gone: the setting alone chooses")
    assert.match(flag.err, /unknown argument: --folder/)
  })

  test("a setting that names no folder of the store copies nothing, says so, and exits 5", async () => {
    const { sb, ws } = handMac()
    fs.writeFileSync(path.join(ws, ".env"), "VOICE_MEMOS_FOLDER=Meetngs # typo\n")
    const r = await byHand(sb, ws, [])
    assert.equal(r.code, 5, r.out + r.err)
    assert.match(r.err, /no Voice Memos folder has the name/)
    assert.doesNotMatch(r.out, /copied|to copy/)
    assert.deepEqual(landed(sb), [])
  })
})

describe("the step, when the setting names no folder", { skip: macOnly }, () => {
  // Release 2 (cr-modules-020 Task 3): the step runs the copy engine, so a setting that names no folder is the
  // engine's `no-folder` (exit 5), and its note is the engine's, under C. The doctor's half of this test (its folder
  // row blocked on that note) moves to Task 6, which rewrites the doctor onto the engine's note.
  test("the step exits 5 and its note says no-folder; set right, the next run copies", async () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ws = workspaceIn(sb)
    const files = workspaceFiles(workspaceKey(ws), sb.home)
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
    const helper = layout(sb.home).helper
    fs.mkdirSync(path.dirname(helper), { recursive: true })
    fs.writeFileSync(helper, "a stand-in for the placed helper\n", { mode: 0o755 })
    const stepIn = async (env: Record<string, string>) => {
      const environment = sandboxed({ ...sb.env, ...env })
      let out = ""
      let err = ""
      const code = await main({
        argv: ["--dry-run"],
        platform: "darwin",
        env: environment,
        home: sb.home,
        cwd: ws,
        out: { write: (c: unknown) => ((out += String(c)), true) },
        err: { write: (c: unknown) => ((err += String(c)), true) },
        launcher: directLauncher({ program: buildLogicVariant(), home: sb.home, env: environment }),
        pinned: sha256(helper),
      })
      return { code, out, err }
    }
    const r = await stepIn({ VOICE_MEMOS_FOLDER: "Meetings Nowhere" })
    assert.equal(r.code, 5, r.out + r.err)
    assert.match(r.err, /voice memos: no Voice Memos folder has the name/)
    const note = JSON.parse(fs.readFileSync(files.lastRun, "utf8"))
    assert.equal(note.outcome, "no-folder")
    // the engine's note keeps the setting's value (a folder's name, which a person typed), never a memo's title
    assert.equal(note.folder, "Meetings Nowhere")
    assert.doesNotMatch(JSON.stringify(note), /northwind weekly|New Recording|harbor/i)
    // set right, the next run reads the folder
    const fixed = await stepIn({ VOICE_MEMOS_FOLDER: "Meetings" })
    assert.equal(fixed.code, 0, fixed.err)
    assert.match(fixed.out, /3 to copy/)
    assert.equal(JSON.parse(fs.readFileSync(files.lastRun, "utf8")).outcome, "ok")
  })
})
