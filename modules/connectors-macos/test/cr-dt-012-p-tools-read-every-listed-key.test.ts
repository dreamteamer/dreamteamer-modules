// cr-dt-012 p-tools-read-every-listed-key: every key connectors-macos 0.4.0 reads (VOICE_MEMOS_FOLDER,
// VOICE_MEMOS_PERSONAL_MARKER, VOICE_MEMOS_INBOX, INBOX_FOLDERS, and VOICE_MEMOS_STATE and VOICE_MEMOS_HELPER_DIR,
// which only find 0.3.0's list and helper), and GOOGLE_CLIENT_SECRET_PATH and WORKSPACE_MCP_CREDENTIALS_DIR in the
// calendar fetch, held only in the user file, is the value the package uses — each shown by what it did with it,
// never by printing a secret file's path. envValue.js refuses GOOGLE_CLIENT_SECRET_PATH (exit 2), and refuses
// exactly the keys dt env --json marks secret or secretPath. No helper starts, and a stand-in fetch: nothing reaches
// Google or the real Voice Memos.
//
// Release 2 (cr-modules-020) replaced 0.3.0's shell tool, so the two cases that ran it (its store, copy record,
// inbox and folder from the user file; VOICE_MEMOS_VIA_HELPER from the user file) became the first case below, on
// the readers the step, setup and the doctor share; VOICE_MEMOS_STORE and VOICE_MEMOS_VIA_HELPER are no keys of it.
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

  test("the step's readers take the folder, the personal marker, the inbox and 0.3.0's list and helper from the user file", () => {
    const base = tempHome("vm-")
    const inbox = path.join(base, "inbox")
    const state = path.join(base, "state", "copied.tsv")
    const helperDir = path.join(base, "helper dir")
    fs.mkdirSync(inbox)
    fs.mkdirSync(path.dirname(state))
    fs.writeFileSync(state, "u2\t2026-11-01\talready.m4a\n")
    fs.mkdirSync(helperDir)
    fs.writeFileSync(path.join(helperDir, "voice-memos-helper"), "an earlier helper\n")
    const lines = [
      `VOICE_MEMOS_STATE=${state}`,
      `VOICE_MEMOS_INBOX=${inbox}`,
      "VOICE_MEMOS_FOLDER=Team calls",
      "VOICE_MEMOS_PERSONAL_MARKER=Private",
      `VOICE_MEMOS_HELPER_DIR=${helperDir}`,
    ]
    const lib = path.join(pkg("connectors-macos"), "dist", "lib", "voiceMemos")
    const read = (home: string) => {
      const script = `
const { chosenFolder } = await import(${JSON.stringify(path.join(lib, "folder.js"))})
const { personalMarker } = await import(${JSON.stringify(path.join(lib, "personal.js"))})
const { inboxRoot } = await import(${JSON.stringify(path.join(lib, "filing.js"))})
const { findLegacy } = await import(${JSON.stringify(path.join(lib, "legacy.js"))})
const env = process.env, root = process.cwd()
const legacy = findLegacy({ env, root, home: ${JSON.stringify(base)} })
console.log(JSON.stringify({
  folder: chosenFolder({ env, root }), marker: personalMarker(env, root), inbox: inboxRoot({ env, root }),
  lists: legacy.lists.map(f => f.path), helpers: legacy.helpers.map(f => f.path),
}))`
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: root,
        encoding: "utf8",
        env: spawnEnv(home),
      })
      assert.equal(r.status, 0, r.stderr + r.stdout)
      return JSON.parse(r.stdout)
    }
    const got = read(userHome(lines))
    assert.equal(got.folder, "Team calls", "VOICE_MEMOS_FOLDER from the user file")
    assert.equal(got.marker, "Private", "VOICE_MEMOS_PERSONAL_MARKER from the user file")
    assert.equal(got.inbox, inbox, "VOICE_MEMOS_INBOX from the user file")
    assert.ok(got.lists.includes(state), "VOICE_MEMOS_STATE from the user file")
    assert.ok(
      got.helpers.includes(path.join(helperDir, "voice-memos-helper")),
      "VOICE_MEMOS_HELPER_DIR from the user file"
    )
    // INBOX_FOLDERS (recordings' key) from the user file, when VOICE_MEMOS_INBOX is not set
    const other = path.join(base, "other inbox")
    fs.mkdirSync(other)
    assert.equal(read(userHome([`INBOX_FOLDERS=${other},${inbox}`])).inbox, other, "INBOX_FOLDERS from the user file")
    // the same reads with the user file's keys gone take the defaults: the values above were the ones used
    const none = read(userHome(null))
    assert.equal(none.folder, "Meetings")
    assert.equal(none.marker, "Personal")
    assert.equal(none.inbox, null)
    assert.ok(!none.lists.includes(state) && !none.helpers.includes(path.join(helperDir, "voice-memos-helper")))
  })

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
    assert.equal(ask("VOICE_MEMOS_INBOX").status, 1, "declared, held by no layer")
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

  // Task 8 (ENV D30): the keys envValue's declared-key check finds for the package are env records, each
  // `env-items/<KEY>.item.yaml` with its key as its id (ESI D17): the five VOICE_MEMOS_* records connectors-macos
  // 0.4.0 ships and recordings' INBOX_FOLDERS. dt env --json names each row's record `env/<KEY>`, the engine's
  // declaration of the key is `env/<KEY>` under the shipping package, and envValue answers each from the user file.
  test("envValue's declared-key check reads the env records: each key the package reads is declared by env/<KEY>", async () => {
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
      "VOICE_MEMOS_PERSONAL_MARKER",
      "VOICE_MEMOS_STATE",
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
          : k === "VOICE_MEMOS_PERSONAL_MARKER"
            ? "Personal"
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

  test("envValue.js with no engine to load exits 4, and the step stops naming the engine and copies nothing", () => {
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
    // the step on a Mac whose helper is placed and pinned (a copy of the package's own), so it goes on to read its
    // settings; with no engine it stops there, before any helper is started
    const inbox = tempHome("no-engine-inbox-")
    const home = userHome([`INBOX_FOLDERS=${inbox}`])
    const placed = path.join(home, "Library", "Application Support", "dreamteamer-connectors-macos", "helper")
    fs.mkdirSync(placed, { recursive: true })
    fs.copyFileSync(path.join(copy, "helper", "dt-voice-memos-helper"), path.join(placed, "dt-voice-memos-helper"))
    fs.chmodSync(path.join(placed, "dt-voice-memos-helper"), 0o755)
    const t = spawnSync(process.execPath, [path.join(copy, "dist", "bin", "voice-memos-step.js"), "--dry-run"], {
      cwd: bare,
      encoding: "utf8",
      env: spawnEnv(home, { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }),
    })
    assert.equal(t.status, 2, t.stderr + t.stdout)
    assert.match(t.stderr, /cannot load the dreamteamer engine/)
    assert.match(t.stderr, /npm install dreamteamer/)
    assert.match(t.stderr, /nothing was copied/)
    assert.doesNotMatch(t.stderr, /\n\s+at /, "a stack trace was printed")
    assert.deepEqual(fs.readdirSync(inbox), [])
  })
})
