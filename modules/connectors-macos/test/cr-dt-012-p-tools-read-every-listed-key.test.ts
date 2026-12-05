// cr-dt-012 p-tools-read-every-listed-key: every key dt-voice-memos reads (VOICE_MEMOS_STORE, VOICE_MEMOS_STATE,
// VOICE_MEMOS_INBOX, VOICE_MEMOS_FOLDER, VOICE_MEMOS_HELPER_DIR), and GOOGLE_CLIENT_SECRET_PATH and
// WORKSPACE_MCP_CREDENTIALS_DIR in the calendar fetch, held only in the user file, is the value the tool uses —
// each shown by what the tool did with it, never by printing a secret file's path. envValue.js, the shell tool's
// reader, refuses GOOGLE_CLIENT_SECRET_PATH (exit 2), and refuses exactly the keys dt env --json marks secret or
// secretPath. A synthetic store, no helper, and a stand-in fetch: nothing reaches Google or the real Voice Memos.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../../../tests/helpers/layered.ts"
import { fixtureStore } from "./helpers.ts"

after(cleanup)
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

describe("cr-dt-012 p-tools-read-every-listed-key", () => {
  const root = layeredWorkspace(["connectors-macos", "connectors-google-workspace"])
  const pkg = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const envValue = path.join(pkg("connectors-macos"), "dist", "lib", "envValue.js")

  test(
    "dt-voice-memos takes its store, copy record, inbox and folder from the user file",
    { skip: process.platform !== "darwin" && "dt-voice-memos runs on macOS only" },
    () => {
      const base = tempHome("vm-")
      const store = path.join(base, "store")
      const inbox = path.join(base, "inbox")
      const state = path.join(base, "state", "copied.tsv")
      fixtureStore(store)
      fs.mkdirSync(inbox)
      fs.mkdirSync(path.dirname(state))
      const since = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10)
      fs.writeFileSync(state, `u2\t${since}\talready.m4a\n`)
      const home = userHome([
        `VOICE_MEMOS_STORE=${store}`,
        `VOICE_MEMOS_STATE=${state}`,
        `VOICE_MEMOS_INBOX=${inbox}`,
        "VOICE_MEMOS_FOLDER=Meetings",
        `VOICE_MEMOS_HELPER_DIR=${path.join(base, "helper dir")}`,
      ])
      const env = spawnEnv(home, {
        PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      })
      const tool = path.join(pkg("connectors-macos"), "dist", "bin", "dt-voice-memos")
      const r = spawnSync(tool, ["--dry-run"], { cwd: root, encoding: "utf8", env })
      assert.equal(r.status, 0, r.stderr + r.stdout)
      assert.match(
        r.stdout,
        /1 to copy, 1 already copied/,
        "VOICE_MEMOS_STATE and VOICE_MEMOS_STORE from the user file"
      )
      assert.match(
        r.stdout,
        new RegExp(`into ${esc(inbox)}/meeting-recordings`),
        "VOICE_MEMOS_INBOX from the user file"
      )
      assert.doesNotMatch(r.stdout, /every Voice Memos folder was read/, "VOICE_MEMOS_FOLDER from the user file")
      assert.ok(!fs.existsSync(path.join(base, "helper dir")), "a named readable store is read with no helper")
      const h = spawnSync(tool, ["harden"], { cwd: root, encoding: "utf8", env })
      assert.equal(h.status, 0, h.stderr + h.stdout)
      assert.match(
        h.stdout,
        new RegExp(`no helper at ${esc(path.join(base, "helper dir"))}/voice-memos-helper`),
        "VOICE_MEMOS_HELPER_DIR"
      )
    }
  )

  // code review round 1, finding via-helper-still-process-only (cr-dt-011's release condition 2): the tool reads
  // VOICE_MEMOS_VIA_HELPER through the layers like every other VOICE_MEMOS_* key. With a readable store named by
  // hand, the key held only in the user file, then only in this workspace's .env, sends the run to the helper. The
  // helper at VOICE_MEMOS_HELPER_DIR is a plain file without its execute bit, so the start gate refuses it (exit 4):
  // nothing is built, signed, started or copied. Without the key the same store is copied directly (exit 0).
  test(
    "VOICE_MEMOS_VIA_HELPER=1 held only in the user file, then only in this workspace's .env, sends dt-voice-memos to the helper",
    { skip: process.platform !== "darwin" && "dt-voice-memos runs on macOS only" },
    () => {
      const base = tempHome("vm-via-")
      const store = path.join(base, "store")
      const inbox = path.join(base, "inbox")
      const helperDir = path.join(base, "helper")
      fixtureStore(store)
      fs.mkdirSync(inbox)
      fs.mkdirSync(helperDir)
      fs.writeFileSync(path.join(helperDir, "voice-memos-helper"), "not a helper\n", { mode: 0o644 })
      const keys = [
        `VOICE_MEMOS_STORE=${store}`,
        `VOICE_MEMOS_STATE=${path.join(base, "state", "copied.tsv")}`,
        `VOICE_MEMOS_INBOX=${inbox}`,
        `VOICE_MEMOS_HELPER_DIR=${helperDir}`,
      ]
      const tool = path.join(pkg("connectors-macos"), "dist", "bin", "dt-voice-memos")
      const runWith = (home: string) =>
        spawnSync(tool, ["--dry-run"], {
          cwd: root,
          encoding: "utf8",
          env: spawnEnv(home, {
            PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
            ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
          }),
        })
      const direct = runWith(userHome(keys))
      assert.equal(direct.status, 0, direct.stderr + direct.stdout)
      assert.match(direct.stdout, /to copy/, "without the key a named readable store is copied directly")
      const fromUser = runWith(userHome([...keys, "VOICE_MEMOS_VIA_HELPER=1"]))
      assert.equal(fromUser.status, 4, fromUser.stderr + fromUser.stdout)
      assert.match(
        fromUser.stderr,
        /helper is there but not executable/,
        "the user file's key sent the run to the helper"
      )
      const envFile = path.join(root, ".env")
      const before = fs.readFileSync(envFile, "utf8")
      try {
        fs.writeFileSync(envFile, `${before}${before.endsWith("\n") || !before ? "" : "\n"}VOICE_MEMOS_VIA_HELPER=1\n`)
        const fromWorkspace = runWith(userHome(keys))
        assert.equal(fromWorkspace.status, 4, fromWorkspace.stderr + fromWorkspace.stdout)
        assert.match(
          fromWorkspace.stderr,
          /helper is there but not executable/,
          "this workspace's .env sent the run to the helper"
        )
      } finally {
        fs.writeFileSync(envFile, before)
      }
      assert.deepEqual(fs.readdirSync(inbox), [], "nothing was copied")
    }
  )

  test("the calendar fetch uses the user file's OAuth client file and credentials folder, and never prints the client file's path", () => {
    const base = tempHome("gcal-")
    const keys = path.join(base, "secret client", "oauth.keys.json")
    const creds = path.join(base, "creds")
    fs.mkdirSync(path.dirname(keys), { recursive: true })
    fs.mkdirSync(creds)
    fs.writeFileSync(
      keys,
      JSON.stringify({ installed: { client_id: "stand-in-id", client_secret: "stand-in-secret" } })
    )
    fs.writeFileSync(
      path.join(creds, "dana@northwind.example.json"),
      JSON.stringify({
        refresh_token: "stand-in-refresh",
        scopes: ["https://www.googleapis.com/auth/calendar.readonly"],
      })
    )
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
    const home = userHome([`GOOGLE_CLIENT_SECRET_PATH=${keys}`, `WORKSPACE_MCP_CREDENTIALS_DIR=${creds}`])
    const r = spawnSync(
      process.execPath,
      [
        "--import",
        stub,
        path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"),
        "calendars",
        "dana@northwind.example",
      ],
      { cwd: root, encoding: "utf8", env: spawnEnv(home) }
    )
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const listed = JSON.parse(r.stdout)
    assert.equal(listed[0].id, "team@northwind.example")
    assert.ok(
      !(r.stdout + r.stderr).includes(keys) && !(r.stdout + r.stderr).includes("secret client"),
      "the client file's path was printed"
    )
    // the same run with the user file's keys gone fails on the defaults: the values above were the ones used
    const none = spawnSync(
      process.execPath,
      [
        "--import",
        stub,
        path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"),
        "calendars",
        "dana@northwind.example",
      ],
      { cwd: root, encoding: "utf8", env: spawnEnv(userHome(null)) }
    )
    assert.notEqual(none.status, 0)
  })

  test("envValue.js refuses GOOGLE_CLIENT_SECRET_PATH with exit 2, and exactly the keys dt env marks secret or secretPath", () => {
    const home = userHome([
      `GOOGLE_CLIENT_SECRET_PATH=${path.join(tempHome("k-"), "keys.json")}`,
      "VOICE_MEMOS_FOLDER=Meetings",
    ])
    const ask = (key: string) =>
      spawnSync(process.execPath, [envValue, key, root], { cwd: root, encoding: "utf8", env: spawnEnv(home) })
    const secret = ask("GOOGLE_CLIENT_SECRET_PATH")
    assert.equal(secret.status, 2, secret.stderr)
    assert.equal(secret.stdout, "")
    const folder = ask("VOICE_MEMOS_FOLDER")
    assert.equal(folder.status, 0, folder.stderr)
    assert.equal(folder.stdout, "Meetings\n")
    assert.equal(ask("VOICE_MEMOS_STORE").status, 1, "declared, held by no layer")
    assert.equal(ask("NOT_DECLARED_BY_ANYONE").status, 2)
    const listed = run(root, ["env", "--json"], spawnEnv(home))
    assert.equal(listed.status, 0, listed.stderr)
    const rows: { key: string; secret: boolean; secretPath: boolean }[] = JSON.parse(listed.stdout).rows
    assert.ok(rows.length > 5)
    for (const k of new Set(rows.map(x => x.key))) {
      const marked = rows.some(x => x.key === k && (x.secret || x.secretPath))
      const code = ask(k).status
      if (marked) assert.equal(code, 2, `${k} is marked secret or secretPath, and envValue answered ${code}`)
      else assert.ok(code === 0 || code === 1, `${k} is not secret, and envValue refused it (${code})`)
    }
  })

  // Task 8 (ENV D30): the keys envValue's declared-key check finds for the shell tool are env records, each
  // `env-items/<KEY>.item.yaml` with its key as its id (ESI D17): the six VOICE_MEMOS_* records connectors-macos
  // ships and recordings' INBOX_FOLDERS. dt env --json names each row's record `env/<KEY>`, the engine's
  // declaration of the key is `env/<KEY>` under the shipping package, and envValue answers each from the user file.
  test("envValue's declared-key check reads the env records: each key the shell tool reads is declared by env/<KEY>", async () => {
    const keyIds = (m: string) =>
      fs
        .readdirSync(path.join(pkg(m), "env-items"))
        .filter(f => f.endsWith(".item.yaml"))
        .map(f => f.slice(0, -".item.yaml".length))
        .filter(id => /^[A-Z][A-Z0-9_]*$/.test(id))
        .sort()
    const own = keyIds("connectors-macos")
    assert.deepEqual(own, [
      "VOICE_MEMOS_FOLDER",
      "VOICE_MEMOS_HELPER_DIR",
      "VOICE_MEMOS_INBOX",
      "VOICE_MEMOS_STATE",
      "VOICE_MEMOS_STORE",
      "VOICE_MEMOS_VIA_HELPER",
    ])
    assert.ok(keyIds("recordings").includes("INBOX_FOLDERS"), "recordings ships env-items/INBOX_FOLDERS.item.yaml")
    const shipper: Record<string, string> = Object.fromEntries([
      ...own.map(k => [k, "@dreamteamer/connectors-macos"]),
      ["INBOX_FOLDERS", "@dreamteamer/recordings"],
    ])
    const base = tempHome("records-")
    const held = Object.fromEntries(
      Object.keys(shipper).map(k => [
        k,
        k === "VOICE_MEMOS_FOLDER"
          ? "Meetings"
          : k === "VOICE_MEMOS_VIA_HELPER"
            ? "0"
            : path.join(base, k.toLowerCase()),
      ])
    )
    const home = userHome(Object.entries(held).map(([k, v]) => `${k}=${v}`))
    const listed = run(root, ["env", "--json"], spawnEnv(home))
    assert.equal(listed.status, 0, listed.stderr)
    const rows: { key: string; module: string; item?: string; source: string | null }[] = JSON.parse(listed.stdout).rows
    const dt = createRequire(path.join(root, "package.json"))("dreamteamer")
    const decls: Map<string, { from: string; module?: string }[]> = dt.envDeclarations(await dt.openWorkspace(root))
    for (const [key, m] of Object.entries(shipper)) {
      const row = rows.find(x => x.key === key && x.module === m)
      assert.ok(row, `dt env --json lists ${key} under ${m}`)
      assert.equal(row.item, `env/${key}`, `${key}'s row names its env record`)
      assert.equal(row.source, "user", `${key} is read from the user file`)
      assert.ok(
        (decls.get(key) ?? []).some(d => d.from === `env/${key}` && d.module === m),
        `the engine declares ${key} by env/${key} under ${m}: ${JSON.stringify(decls.get(key))}`
      )
      const r = spawnSync(process.execPath, [envValue, key, root], { cwd: root, encoding: "utf8", env: spawnEnv(home) })
      assert.equal(r.status, 0, `${key}: ${r.stderr}`)
      assert.equal(r.stdout, `${held[key]}\n`)
    }
  })

  test("envValue.js with no engine to load exits 4, and dt-voice-memos stops naming the engine and copies nothing", () => {
    const bare = tempHome("bare-ws-")
    fs.writeFileSync(path.join(bare, "package.json"), JSON.stringify({ name: "bare", private: true }))
    fs.writeFileSync(path.join(bare, "package-lock.json"), "{}\n")
    const copy = path.join(bare, "pkg")
    fs.cpSync(pkg("connectors-macos"), copy, { recursive: true })
    const r = spawnSync(process.execPath, [path.join(copy, "dist", "lib", "envValue.js"), "INBOX_FOLDERS", bare], {
      cwd: bare,
      encoding: "utf8",
      env: spawnEnv(userHome(null)),
    })
    assert.equal(r.status, 4, r.stderr)
    assert.match(r.stderr, /dreamteamer engine/)
    if (process.platform !== "darwin") return
    const inbox = tempHome("no-engine-inbox-")
    const t = spawnSync(path.join(copy, "dist", "bin", "dt-voice-memos"), ["--dry-run"], {
      cwd: bare,
      encoding: "utf8",
      env: spawnEnv(userHome([`INBOX_FOLDERS=${inbox}`]), { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }),
    })
    assert.equal(t.status, 2, t.stderr + t.stdout)
    assert.match(t.stderr, /engine could not be loaded/)
    assert.match(t.stderr, /nothing was copied/)
    assert.deepEqual(fs.readdirSync(inbox), [])
  })
})
