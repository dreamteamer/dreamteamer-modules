// cr-dt-012 l17-module-readers-user-file (acceptance line 17): with INBOX_FOLDERS, TRANSCRIPTION_HOME,
// VOICE_MEMOS_FOLDER, WORK_CALENDARS, LINKEDIN_USER_AGENT and FILES_FOLDER held only in the user file — the
// workspace .env holds none of them, and its dreamteamer.vars does not list INBOX_FOLDERS — each first-party reader
// reads its key: the Voice Memos collector (a synthetic store, a stand-in osascript, no helper), the transcriber (a
// stand-in uv that stops before Python), the calendar fetch's rows and the meetings check (no network), the
// LinkedIn scraper (a stand-in docker, no browser) and dt-wiki. Everything runs in a throwaway workspace and a home
// of its own under DT_TEST_HOME.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run } from "./helpers/workspace.ts"
import { assertTempHome, tempHome } from "./helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, withHome, standIn } from "./helpers/layered.ts"
import { fixtureStore } from "../modules/connectors-macos/test/helpers.ts"
import { SETUP_UNIT as MEETINGS_UNIT } from "../modules/connectors-google-workspace/lib/meetingsSetup.ts"

after(cleanup)

const ROW = "team@northwind.example | northwind | dana@northwind.example"

describe("cr-dt-012 l17: the module readers read keys held only in the user file", () => {
  assertTempHome()
  const root = layeredWorkspace(
    ["recordings", "connectors-macos", "connectors-google-workspace", "connectors-linkedin", "wikis"],
    { env: `REPOS_FOLDER=${tempHome("repos-")}\n`, dropVars: ["INBOX_FOLDERS", "FILES_FOLDER"] }
  )
  const base = tempHome("l17-")
  const inbox = path.join(base, "user-inbox")
  const transcription = path.join(base, "user-transcription")
  const files = path.join(base, "user-files")
  for (const d of [inbox, files]) fs.mkdirSync(d, { recursive: true })
  const home = userHome([
    `INBOX_FOLDERS=${inbox}`,
    `TRANSCRIPTION_HOME=${transcription}`,
    "VOICE_MEMOS_FOLDER=Meetings",
    `WORK_CALENDARS="${ROW}"`,
    "LINKEDIN_USER_AGENT=Mozilla/5.0 (user-file agent)",
    `FILES_FOLDER=${files}`,
  ])
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const bin = path.join(base, "bin")

  test("the fixture: none of the six keys is in the workspace .env, and INBOX_FOLDERS is not a workspace var", () => {
    const text = fs.readFileSync(path.join(root, ".env"), "utf8")
    for (const k of [
      "INBOX_FOLDERS",
      "TRANSCRIPTION_HOME",
      "VOICE_MEMOS_FOLDER",
      "WORK_CALENDARS",
      "LINKEDIN_USER_AGENT",
      "FILES_FOLDER",
    ])
      assert.ok(!new RegExp(`^${k}=`, "m").test(text), `${k} is in the workspace .env`)
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
    assert.ok(!(pkg.dreamteamer.vars ?? []).includes("INBOX_FOLDERS"))
  })

  test(
    "the Voice Memos collector copies into the user file's INBOX_FOLDERS, from its VOICE_MEMOS_FOLDER",
    { skip: process.platform !== "darwin" && "dt-voice-memos runs on macOS only" },
    () => {
      const store = path.join(base, "store")
      fixtureStore(store)
      standIn(bin, "osascript", "#!/bin/sh\nexit 0\n")
      const r = spawnSync(path.join(pkgOf("connectors-macos"), "dist", "bin", "dt-voice-memos"), ["--dry-run"], {
        cwd: root,
        encoding: "utf8",
        env: spawnEnv(home, {
          PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
          VOICE_MEMOS_STORE: store,
          VOICE_MEMOS_STATE: path.join(base, "state", "copied.tsv"),
          VOICE_MEMOS_HELPER_DIR: path.join(base, "no-helper"),
          ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        }),
      })
      assert.equal(r.status, 0, r.stderr + r.stdout)
      assert.match(r.stdout, new RegExp(`into ${inbox.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/meeting-recordings`))
      assert.ok(
        !/every Voice Memos folder was read/.test(r.stdout),
        "VOICE_MEMOS_FOLDER from the user file was not read"
      )
      assert.ok(!fs.existsSync(path.join(base, "no-helper")), "no helper was built")
    }
  )

  test("the transcriber passes the user file's TRANSCRIPTION_HOME to uv (a stand-in that stops before Python)", () => {
    const seen = path.join(base, "uv-env.txt")
    standIn(bin, "uv", `#!/bin/sh\nenv > "${seen}"\nexit 0\n`)
    const r = spawnSync(process.execPath, [path.join(pkgOf("recordings"), "dist", "bin", "transcribe.js"), "sync"], {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home, { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` }),
    })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const env = fs.readFileSync(seen, "utf8")
    assert.match(env, new RegExp(`^TRANSCRIPTION_HOME=${transcription}$`, "m"))
    assert.match(env, new RegExp(`^UV_PROJECT_ENVIRONMENT=${path.join(transcription, "venv")}$`, "m"))
  })

  test("the calendar fetch reads the user file's WORK_CALENDARS rows, with no network", () => {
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
    assert.equal(rows.length, 1)
    assert.equal(rows[0].account, "dana@northwind.example")
  })

  test("the meetings check reads the user file's WORK_CALENDARS as configured", () => {
    const checks = withHome(home, () =>
      MEETINGS_UNIT.inspect({
        root,
        env: {},
        receiptDir: path.join(root, ".dreamteamer", "setup", "meetings"),
      } as never)
    ).checks
    const row = checks.find((c: { id: string }) => c.id === "meetings.work-calendars")
    assert.equal(row.status, "configured", JSON.stringify(row))
    assert.deepEqual(row.evidence, { source: "user file", rows: 1 })
  })

  test("the LinkedIn scraper passes the user file's LINKEDIN_USER_AGENT to its container (a stand-in docker, no browser)", () => {
    const argsFile = path.join(base, "docker-args.json")
    fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true }) // the profile a login left
    standIn(
      bin,
      "docker",
      `#!/usr/bin/env node
const fs = require("node:fs")
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)))
let buf = ""
process.stdin.on("data", d => {
  buf += d
  let i
  while ((i = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!line.trim()) continue
    const m = JSON.parse(line)
    const result = m.method === "initialize" ? { serverInfo: { name: "stand-in", version: "0" } } : { content: [{ type: "text", text: "{}" }] }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n")
  }
})
process.on("SIGTERM", () => process.exit(0))
`
    )
    fs.renameSync(path.join(bin, "docker"), path.join(bin, "docker.cjs"))
    standIn(bin, "docker", `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "docker.cjs")}" "$@"\n`)
    const r = spawnSync(
      process.execPath,
      [
        path.join(root, ".dreamteamer", "skills", "scraping-contacts", "bin", "li.mjs"),
        "get_person_profile",
        '{"linkedin_username":"dana-oren"}',
      ],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 60_000,
        env: spawnEnv(home, { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` }),
      }
    )
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const args: string[] = JSON.parse(fs.readFileSync(argsFile, "utf8"))
    assert.ok(args.includes("USER_AGENT=Mozilla/5.0 (user-file agent)"), JSON.stringify(args))
  })

  test("dt-wiki renders the user file's FILES_FOLDER: a wiki under it is listed", () => {
    fs.mkdirSync(path.join(files, "wikis", "field-guide"), { recursive: true })
    fs.writeFileSync(path.join(files, "wikis", "field-guide", "index.md"), "---\ntitle: Field Guide\n---\n")
    const r = spawnSync(process.execPath, [path.join(pkgOf("wikis"), "dist", "bin", "wiki.js"), "list", "--json"], {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home, { NO_COLOR: "1" }),
    })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /field-guide/)
  })

  test("doctor warns that WORK_CALENDARS, scope workspace, is held in the user file", () => {
    const r = run(root, ["doctor"], spawnEnv(home))
    const out = r.stdout + r.stderr
    assert.match(out, /WORK_CALENDARS[^\n]*scope: workspace, but the user file holds it/, out)
    assert.match(out, /dt env move WORK_CALENDARS --to workspace/)
  })

  test("the workspace's own env file was never written by these reads", () => {
    const text = fs.readFileSync(path.join(root, ".env"), "utf8")
    assert.ok(!/INBOX_FOLDERS|WORK_CALENDARS|FILES_FOLDER=/.test(text), text)
    assert.ok(run(root, ["env", "--json"], spawnEnv(home)).status === 0)
  })
})
