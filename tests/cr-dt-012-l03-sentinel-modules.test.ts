// cr-dt-012 l03-sentinel-modules (acceptance line 3, the module details). The three sentinels of plan 1's
// l03-sentinel-engine — a secret's value (S3KRET-n), a secret file's path (SPATH-n) and an ordinary path
// (OPATH-n) — are put in the user file, then in the workspace's .env, then in the shell (the process environment
// every command runs with), with the eight changed packages installed in a throwaway workspace. Over dt doctor, dt status and dt setup (each unit with --json, and a refused input),
// neither the secret's nor the secret file's sentinel appears, and no ordinary path's sentinel appears in any
// setup or doctor detail. Over the module tools — dt files status, dt-wiki, the Voice Memos step, the transcriber,
// gcal.mjs and li.mjs, in their dry or listing modes, with every program they start stood in — neither the secret's
// nor the secret file's sentinel appears (a tool may print an ordinary path where listing it is its job).
//
// The secret: ASANA_PAT (perspective's token) and a workspace var declared secret, SENTINEL_TOKEN. The secret
// file: GOOGLE_CLIENT_SECRET_PATH (secret-path), absent or a folder (the shell layer runs both). The ordinary paths:
// every path key the packages declare. No network, browser, Voice Memos helper or Python runs.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run, editPkg, BIN } from "./helpers/workspace.ts"
import { assertTempHome, tempHome } from "./helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "./helpers/layered.ts"

after(cleanup)

const MODULES = [
  "recordings",
  "connectors-macos",
  "connectors-google-workspace",
  "connectors-linkedin",
  "wikis",
  "perspective",
  "proofs",
  "files",
]
const UNITS = ["google-workspace", "meetings", "macos-voice-memos", "files", "perspective", "recordings", "wikis"]
const PATH_KEYS = [
  "TRANSCRIPTION_HOME",
  "FILES_FOLDER",
  "INBOX_FOLDERS",
  "WORKSPACE_MCP_CREDENTIALS_DIR",
  "VOICE_MEMOS_HELPER_DIR",
  "VOICE_MEMOS_INBOX",
  "VOICE_MEMOS_STATE",
]
const ROW = "team@northwind.example | northwind | dana@northwind.example"

/** A docker stand-in that answers li.mjs's MCP handshake and one tool call, and starts nothing. */
const DOCKER = `#!/usr/bin/env node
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
/** A fetch that answers the token and calendar-list calls, so no request leaves the machine. */
const FETCH = `globalThis.fetch = async url => {
  const token = String(url).startsWith("https://oauth2.googleapis.com/token")
  const body = token ? { access_token: "stand-in-token" } : { items: [] }
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
}
`

describe("cr-dt-012 l03-sentinel-modules: no module output prints a secret or a secret file's path", () => {
  assertTempHome()
  const root = layeredWorkspace(MODULES, { env: `WORK_CALENDARS="${ROW}"\n` })
  editPkg(root, pkg => {
    pkg.dreamteamer.vars = [...(pkg.dreamteamer.vars ?? []), { name: "SENTINEL_TOKEN", secret: true }]
  })
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const tools = tempHome("l03-bin-")
  standIn(tools, "uv", "#!/bin/sh\nexit 0\n")
  standIn(tools, "osascript", "#!/bin/sh\nexit 0\n")
  standIn(tools, "docker.cjs", DOCKER)
  standIn(tools, "docker", `#!/bin/sh\nexec "${process.execPath}" "${path.join(tools, "docker.cjs")}" "$@"\n`)
  const fetchStub = path.join(tools, "fetch-stand-in.mjs")
  fs.writeFileSync(fetchStub, FETCH)
  const PATH = `${tools}:${path.dirname(process.execPath)}:/usr/bin:/bin`

  test("the fixture: compiled, a drive on FILES_FOLDER, SENTINEL_TOKEN marked secret and GOOGLE_CLIENT_SECRET_PATH a secret path", () => {
    const env = spawnEnv(userHome(null))
    const compiled = run(root, ["compile"], env)
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
    const drive = run(root, ["add", "file-drives", "Shared drive", "--path", "${env:FILES_FOLDER}"], env)
    assert.equal(drive.status, 0, drive.stdout + drive.stderr)
    const rows: { key: string; secret: boolean; secretPath: boolean }[] = JSON.parse(
      run(root, ["env", "--json"], env).stdout
    ).rows
    assert.equal(rows.find(r => r.key === "SENTINEL_TOKEN")?.secret, true)
    assert.equal(rows.find(r => r.key === "GOOGLE_CLIENT_SECRET_PATH")?.secretPath, true)
  })

  let n = 0
  for (const [layer, spathKind] of [
    ["user", "absent"],
    ["workspace", "folder"],
    // code review round 1, finding l03-modules-omits-shell-layer: line 3 names the shell as the third layer, so a
    // detail that renders a value only when it comes from the process (a unit reading ctx.env flat, a tool's own
    // process.env read) is caught here too
    ["shell", "absent"],
    ["shell", "folder"],
  ] as const) {
    test(`${layer} layer, the secret file ${spathKind}: no output prints a secret or a secret file's path`, () => {
      n++
      const base = tempHome(`l03-${n}-`)
      const secret = `S3KRET-${n}`
      const spath = spathKind === "absent" ? `${base}/SPATH-${n}` : `${base}/SPATH-${n}-dir/`
      if (spathKind === "folder") fs.mkdirSync(spath)
      const opath = (k: string) => `${base}/OPATH-${n}-${k}`
      if (spathKind === "folder") for (const k of PATH_KEYS) fs.mkdirSync(opath(k), { recursive: true })
      const lines = [
        `SENTINEL_TOKEN=${secret}`,
        `ASANA_PAT=${secret}-asana`,
        `GOOGLE_CLIENT_SECRET_PATH=${spath}`,
        `WORK_CALENDARS="${ROW}"`,
        ...PATH_KEYS.map(k => `${k}=${opath(k)}`),
      ]
      const home = userHome(layer === "user" ? lines.filter(l => !l.startsWith("WORK_CALENDARS")) : null)
      fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true })
      fs.writeFileSync(
        path.join(root, ".env"),
        layer === "workspace" ? lines.join("\n") + "\n" : `WORK_CALENDARS="${ROW}"\n`
      )
      const shell =
        layer === "shell"
          ? Object.fromEntries(
              lines
                .filter(l => !l.startsWith("WORK_CALENDARS"))
                .map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
            )
          : {}
      const env = spawnEnv(home, { ...shell, PATH })
      if (layer === "shell") assert.equal(env.SENTINEL_TOKEN, secret, "the sentinels are in the process environment")

      // ── engine outputs over the modules: no secret, no secret file, and no ordinary path in a detail ──
      const outs: [string, string][] = []
      const dt = (args: string[]) => {
        const r = run(root, args, env)
        assert.notEqual(r.status, null, `dt ${args.join(" ")} did not finish`)
        outs.push([`dt ${args.join(" ")}`, r.stdout + r.stderr])
        return r
      }
      dt(["doctor"])
      dt(["doctor", "--json"])
      dt(["status"])
      for (const unit of UNITS) dt(["setup", unit, "--json"])
      dt(["setup", "--json"])
      // a refused input: a transcription home inside the workspace
      const refused = dt([
        "setup",
        "recordings",
        "--input",
        `TRANSCRIPTION_HOME=${path.join(root, `OPATH-${n}-inside`)}`,
      ])
      assert.notEqual(refused.status, 0, "the inside home was not refused")
      for (const [what, out] of outs) {
        assert.ok(!out.includes(secret), `${layer}: ${what} printed the secret\n${out}`)
        assert.ok(!out.includes(`SPATH-${n}`), `${layer}: ${what} printed the secret file's path\n${out}`)
        assert.ok(!out.includes(`OPATH-${n}`), `${layer}: ${what} printed an ordinary path\n${out}`)
      }
      const doctor = outs[0][1]
      if (spathKind === "absent")
        assert.match(doctor, /drive shared-drive: the folder FILES_FOLDER names does not exist on this machine/)

      // ── the module tools, dry or listing: no secret, no secret file ──
      const toolOuts: [string, string][] = []
      const tool = (what: string, cmd: string, args: string[]) => {
        const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8", env, timeout: 60_000 })
        assert.notEqual(r.status, null, `${what} did not finish: ${r.error ?? ""}`)
        toolOuts.push([what, r.stdout + r.stderr])
      }
      tool("dt files status", process.execPath, [BIN, "files", "status"])
      tool("dt-wiki list", process.execPath, [path.join(pkgOf("wikis"), "dist", "bin", "wiki.js"), "list", "--json"])
      if (process.platform === "darwin")
        tool("voice-memos-step --dry-run", process.execPath, [
          path.join(pkgOf("connectors-macos"), "dist", "bin", "voice-memos-step.js"),
          "--dry-run",
        ])
      tool("transcribe sync", process.execPath, [
        path.join(pkgOf("recordings"), "dist", "bin", "transcribe.js"),
        "sync",
      ])
      const gcal = path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs")
      // a stored credential, so the calendar run gets as far as reading the OAuth client file
      const creds = opath("WORKSPACE_MCP_CREDENTIALS_DIR")
      fs.mkdirSync(creds, { recursive: true })
      fs.writeFileSync(
        path.join(creds, "dana@northwind.example.json"),
        JSON.stringify({
          refresh_token: "stand-in-refresh",
          scopes: ["https://www.googleapis.com/auth/calendar.readonly"],
        })
      )
      tool("gcal rows", process.execPath, [gcal, "rows"])
      tool("gcal calendars", process.execPath, ["--import", fetchStub, gcal, "calendars", "dana@northwind.example"])
      tool("li get_person_profile", process.execPath, [
        path.join(root, ".dreamteamer", "skills", "scraping-contacts", "bin", "li.mjs"),
        "get_person_profile",
        '{"linkedin_username":"dana-oren"}',
      ])
      for (const [what, out] of toolOuts) {
        assert.ok(!out.includes(secret), `${layer}: ${what} printed the secret\n${out}`)
        assert.ok(!out.includes(`SPATH-${n}`), `${layer}: ${what} printed the secret file's path\n${out}`)
      }
      // the gcal run reached the client-file read: it names the key, not the path
      const calendars = toolOuts.find(([w]) => w === "gcal calendars")![1]
      assert.match(calendars, /GOOGLE_CLIENT_SECRET_PATH/, calendars)
    })
  }
})
