// HELD-OUT (cr-dt-012, rnd/tests dreamteamer-modules/cr-dt-012-h8-empty-process-value-falls-through).
//
// A key exported as an empty string, and again as a blank one (spaces only), while the user file holds a value: every
// node reader, envValue.js and dt-voice-memos read the user file's value, as dt env reports it (source user). None
// treats the empty or blank export as set, none falls back to its built-in default, none reports the key missing.
// Written by the test stage from the record's steps and expected; the builder never read it.
//
// A throwaway workspace whose .env holds none of the keys, a home of its own under DT_TEST_HOME holding them in its
// user file, stand-ins for uv, docker, osascript and fetch, and a synthetic Voice Memos store: no network, no
// browser, no helper.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { cleanup, run } from "../helpers/workspace.ts"
import { assertTempHome, tempHome } from "../helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, withHome, standIn } from "../helpers/layered.ts"
import { fixtureStore } from "../../modules/connectors-macos/test/helpers.ts"
import { SETUP_UNIT as MEETINGS_UNIT } from "../../modules/connectors-google-workspace/lib/meetingsSetup.ts"

after(cleanup)

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const BLANKS: [string, string][] = [
  ["empty", ""],
  ["blank", "   "],
]
const ROW = "team@northwind.example | northwind | dana@northwind.example"

describe("cr-dt-012 h8-empty-process-value-falls-through", () => {
  assertTempHome()
  const root = layeredWorkspace(
    ["recordings", "connectors-macos", "connectors-google-workspace", "connectors-linkedin", "wikis", "perspective"],
    { env: "", dropVars: ["INBOX_FOLDERS"] }
  )
  const base = tempHome("h8-")
  const inbox = path.join(base, "user-inbox")
  const state = path.join(base, "user-state", "copied.tsv")
  const transcription = path.join(base, "user-transcription")
  const creds = path.join(base, "user-creds")
  const files = path.join(base, "user-files")
  const repos = path.join(base, "user-repos")
  const keysFile = path.join(base, "client", "oauth.keys.json")
  for (const d of [inbox, files, repos, creds, path.dirname(keysFile)]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(keysFile, JSON.stringify({ installed: { client_id: "stand-in-id", client_secret: "stand-in" } }))
  fs.writeFileSync(
    path.join(creds, "dana@northwind.example.json"),
    JSON.stringify({ refresh_token: "stand-in-refresh", scopes: ["https://www.googleapis.com/auth/calendar.readonly"] })
  )
  const USER: Record<string, string> = {
    INBOX_FOLDERS: inbox,
    VOICE_MEMOS_STATE: state,
    TRANSCRIPTION_HOME: transcription,
    TRANSCRIPTION_LANGUAGE: "he",
    VOICE_MEMOS_FOLDER: "Meetings",
    WORK_CALENDARS: ROW,
    WORKSPACE_MCP_CREDENTIALS_DIR: creds,
    LINKEDIN_USER_AGENT: "Mozilla/5.0 (h8 user-file agent)",
    FILES_FOLDER: files,
    REPOS_FOLDER: repos,
  }
  const home = userHome([
    ...Object.entries(USER).map(([k, v]) => (k === "WORK_CALENDARS" ? `${k}="${v}"` : `${k}=${v}`)),
    `GOOGLE_CLIENT_SECRET_PATH=${keysFile}`,
  ])
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const bin = path.join(base, "bin")
  const PATH = `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`
  const TMP = process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}
  /** The reader's environment: this home, every reader key blanked, then `keys` exported as `value`. */
  const envWith = (keys: string[], value: string, extra: Record<string, string> = {}) =>
    spawnEnv(home, { PATH, ...TMP, ...Object.fromEntries(keys.map(k => [k, value])), ...extra })

  test("the fixture: the workspace .env holds none of the keys", () => {
    const text = fs.readFileSync(path.join(root, ".env"), "utf8")
    for (const k of Object.keys(USER)) assert.ok(!new RegExp(`^\\s*${k}\\s*=`, "m").test(text), `${k} is in .env`)
  })

  for (const [label, value] of BLANKS) {
    describe(`each key exported ${label} (${JSON.stringify(value)})`, () => {
      test("dt env reports every key from the user file, not from the shell", () => {
        const r = run(root, ["env", "--json"], envWith(Object.keys(USER), value))
        assert.equal(r.status, 0, r.stdout + r.stderr)
        const rows: { key: string; source: string | null; state?: string }[] = JSON.parse(r.stdout).rows
        for (const k of Object.keys(USER)) {
          const row = rows.find(x => x.key === k)
          assert.ok(row, `dt env --json lists ${k}`)
          assert.equal(row.source, "user", `${k} exported ${label}: ${JSON.stringify(row)}`)
        }
      })

      test("the transcriber passes the user file's TRANSCRIPTION_HOME and TRANSCRIPTION_LANGUAGE to uv", () => {
        const seen = path.join(base, `uv-env-${label}.txt`)
        standIn(bin, "uv", `#!/bin/sh\nenv > "${seen}"\nexit 0\n`)
        const r = spawnSync(
          process.execPath,
          [path.join(pkgOf("recordings"), "dist", "bin", "transcribe.js"), "sync"],
          {
            cwd: root,
            encoding: "utf8",
            env: envWith(["TRANSCRIPTION_HOME", "TRANSCRIPTION_LANGUAGE"], value),
          }
        )
        assert.equal(r.status, 0, r.stderr + r.stdout)
        const env = fs.readFileSync(seen, "utf8")
        assert.match(env, new RegExp(`^TRANSCRIPTION_HOME=${esc(transcription)}$`, "m"))
        assert.match(env, /^TRANSCRIPTION_LANGUAGE=he$/m)
        assert.match(env, new RegExp(`^UV_PROJECT_ENVIRONMENT=${esc(path.join(transcription, "venv"))}$`, "m"))
      })

      test("folderSetting prints the user file's VOICE_MEMOS_FOLDER", () => {
        const r = spawnSync(
          process.execPath,
          [path.join(pkgOf("connectors-macos"), "dist", "lib", "folderSetting.js"), root],
          { cwd: root, encoding: "utf8", env: envWith(["VOICE_MEMOS_FOLDER"], value) }
        )
        assert.equal(r.status, 0, r.stderr)
        assert.equal(r.stdout, "Meetings\n")
      })

      test("the calendar fetch reads the user file's WORK_CALENDARS rows", () => {
        const r = spawnSync(
          process.execPath,
          [path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"), "rows"],
          { cwd: root, encoding: "utf8", env: envWith(["WORK_CALENDARS"], value) }
        )
        assert.equal(r.status, 0, r.stderr + r.stdout)
        const rows = JSON.parse(r.stdout)
        assert.equal(rows.length, 1)
        assert.equal(rows[0].account, "dana@northwind.example")
      })

      test("the calendar fetch uses the user file's WORKSPACE_MCP_CREDENTIALS_DIR (a stand-in fetch, no network)", () => {
        const stub = path.join(base, "fetch-stand-in.mjs")
        fs.writeFileSync(
          stub,
          `globalThis.fetch = async url => {
  const token = String(url).startsWith("https://oauth2.googleapis.com/token")
  const body = token ? { access_token: "stand-in-token" } : { items: [{ id: "team@northwind.example", summary: "Team", accessRole: "owner" }] }
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
}
`
        )
        const r = spawnSync(
          process.execPath,
          [
            "--import",
            pathToFileURL(stub).href,
            path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"),
            "calendars",
            "dana@northwind.example",
          ],
          { cwd: root, encoding: "utf8", env: envWith(["WORKSPACE_MCP_CREDENTIALS_DIR"], value) }
        )
        assert.equal(r.status, 0, r.stderr + r.stdout)
        assert.equal(JSON.parse(r.stdout)[0].id, "team@northwind.example")
      })

      test("the meetings check reads the user file's WORK_CALENDARS as configured", () => {
        const checks = withHome(home, () => {
          process.env.WORK_CALENDARS = value
          try {
            return MEETINGS_UNIT.inspect({
              root,
              env: { ...process.env, WORK_CALENDARS: value },
              receiptDir: path.join(root, ".dreamteamer", "setup", "meetings"),
            } as never).checks
          } finally {
            delete process.env.WORK_CALENDARS
          }
        })
        const row = checks.find((c: { id: string }) => c.id === "meetings.work-calendars")
        assert.equal(row.status, "configured", JSON.stringify(row))
        assert.deepEqual(row.evidence, { source: "user file", rows: 1 })
      })

      test("the LinkedIn scraper passes the user file's LINKEDIN_USER_AGENT to its container (a stand-in docker)", () => {
        const argsFile = path.join(base, `docker-args-${label}.json`)
        fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true })
        fs.writeFileSync(
          path.join(bin, "docker.cjs"),
          `const fs = require("node:fs")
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
        standIn(bin, "docker", `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "docker.cjs")}" "$@"\n`)
        const r = spawnSync(
          process.execPath,
          [
            path.join(root, ".dreamteamer", "skills", "scraping-contacts", "bin", "li.mjs"),
            "get_person_profile",
            '{"linkedin_username":"dana-oren"}',
          ],
          { cwd: root, encoding: "utf8", timeout: 60_000, env: envWith(["LINKEDIN_USER_AGENT"], value) }
        )
        assert.equal(r.status, 0, r.stderr + r.stdout)
        assert.doesNotMatch(r.stderr, /no LINKEDIN_USER_AGENT set/)
        const args: string[] = JSON.parse(fs.readFileSync(argsFile, "utf8"))
        assert.ok(args.includes(`USER_AGENT=${USER.LINKEDIN_USER_AGENT}`), JSON.stringify(args))
      })

      test("dt-wiki renders the user file's FILES_FOLDER: a wiki under it is listed", () => {
        fs.mkdirSync(path.join(files, "wikis", "field-guide"), { recursive: true })
        fs.writeFileSync(path.join(files, "wikis", "field-guide", "index.md"), "---\ntitle: Field Guide\n---\n")
        const r = spawnSync(
          process.execPath,
          [path.join(pkgOf("wikis"), "dist", "bin", "wiki.js"), "list", "--json"],
          { cwd: root, encoding: "utf8", env: envWith(["FILES_FOLDER"], value, { NO_COLOR: "1" }) }
        )
        assert.equal(r.status, 0, r.stderr + r.stdout)
        assert.match(r.stdout, /field-guide/)
      })

      test("perspective's readEnv, render and templatize take the user file's FILES_FOLDER and REPOS_FOLDER", () => {
        const lib = path.join(
          pkgOf("perspective"),
          "dist",
          "skills",
          "running-retrospectives",
          "lib",
          "workspace.mjs"
        )
        const probe = `
const w = await import(${JSON.stringify(pathToFileURL(lib).href)})
const env = w.readEnv()
console.log(JSON.stringify({
  files: env.FILES_FOLDER ?? null,
  repos: env.REPOS_FOLDER ?? null,
  rendered: w.render("\${env:FILES_FOLDER}/x"),
  templated: w.templatize(${JSON.stringify(path.join(repos, "project"))}),
}))`
        const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
          cwd: root,
          encoding: "utf8",
          env: envWith(["FILES_FOLDER", "REPOS_FOLDER"], value),
        })
        assert.equal(r.status, 0, r.stderr)
        const got = JSON.parse(r.stdout)
        assert.equal(got.files, files)
        assert.equal(got.repos, repos)
        assert.equal(got.rendered, path.join(files, "x"))
        assert.equal(got.templated, "${env:REPOS_FOLDER}/project")
      })

      for (const key of ["INBOX_FOLDERS", "VOICE_MEMOS_STATE"])
        test(`envValue.js ${key} exits 0 with the user file's value`, () => {
          const r = spawnSync(
            process.execPath,
            [path.join(pkgOf("connectors-macos"), "dist", "lib", "envValue.js"), key, root],
            { cwd: root, encoding: "utf8", env: envWith([key], value) }
          )
          assert.equal(r.status, 0, r.stderr)
          assert.equal(r.stdout, `${USER[key]}\n`)
        })

      test(
        "dt-voice-memos copies into the user file's inbox and keeps state in the user file's VOICE_MEMOS_STATE",
        { skip: process.platform !== "darwin" && "dt-voice-memos runs on macOS only" },
        () => {
          const store = path.join(base, `store-${label}`)
          fixtureStore(store)
          standIn(bin, "osascript", "#!/bin/sh\nexit 0\n")
          fs.rmSync(path.join(inbox, "meeting-recordings"), { recursive: true, force: true })
          fs.rmSync(state, { force: true })
          const r = spawnSync(path.join(pkgOf("connectors-macos"), "dist", "bin", "dt-voice-memos"), [], {
            cwd: root,
            encoding: "utf8",
            env: envWith(["INBOX_FOLDERS", "VOICE_MEMOS_STATE", "VOICE_MEMOS_FOLDER", "VOICE_MEMOS_INBOX"], value, {
              VOICE_MEMOS_STORE: store,
              VOICE_MEMOS_HELPER_DIR: path.join(base, "no-helper"),
            }),
          })
          assert.equal(r.status, 0, r.stderr + r.stdout)
          assert.doesNotMatch(r.stderr, /no inbox/)
          assert.match(r.stdout, new RegExp(`into ${esc(inbox)}/meeting-recordings`))
          assert.doesNotMatch(r.stdout, /every Voice Memos folder was read/, "VOICE_MEMOS_FOLDER from the user file")
          const landed = fs.readdirSync(path.join(inbox, "meeting-recordings"))
          assert.ok(landed.length >= 1, `nothing landed in the user file's inbox: ${r.stdout}`)
          assert.ok(fs.existsSync(state), "no copy record at the user file's VOICE_MEMOS_STATE")
          assert.equal(fs.readFileSync(state, "utf8").trim().split("\n").length, landed.length)
          assert.ok(
            !fs.existsSync(path.join(home, ".local", "state", "dreamteamer", "voice-memos-copied.tsv")),
            "the default copy record was written"
          )
          assert.ok(!fs.existsSync(path.join(base, "no-helper")), "no helper was built")
        }
      )
    })
  }

  test("none of these reads wrote the workspace's .env", () => {
    assert.equal(fs.readFileSync(path.join(root, ".env"), "utf8"), "")
  })
})
