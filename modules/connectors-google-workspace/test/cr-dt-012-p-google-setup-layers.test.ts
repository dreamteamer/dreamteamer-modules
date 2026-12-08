// cr-dt-012 p-google-setup-layers (code review round 1, findings google-setup-copies-user-file-into-env and
// credential-store-path-in-setup-json). Through the engine, in a throwaway workspace with a home of its own:
// - a plain `dt setup google-workspace` never copies WORKSPACE_MCP_CREDENTIALS_DIR or GOOGLE_CLIENT_SECRET_PATH from
//   the user file, or from the shell, into this workspace's .env: a key the layered reader already finds is satisfied,
//   whatever its source (ENV Q1, D16, D18). Only a value the person gives (--input) is written, to the workspace .env;
// - after create-credential-store runs (`--allow machine`), neither `dt setup --json` nor its human output names the
//   folder WORKSPACE_MCP_CREDENTIALS_DIR names: the key, or the store's targetId, never the path (line 3).
// No Google call: the account steps are the owner's and never run here.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { assertTempHome, tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, userFileOf } from "../../../tests/helpers/layered.ts"

after(cleanup)

const KEYS = ["WORKSPACE_MCP_CREDENTIALS_DIR", "GOOGLE_CLIENT_SECRET_PATH"]
/** An owner-only store folder and an owner-only OAuth client file, outside the workspace. */
function paths(prefix: string) {
  const base = tempHome(prefix)
  const store = path.join(base, "store")
  fs.mkdirSync(store, { mode: 0o700 })
  const client = path.join(base, "client.json")
  fs.writeFileSync(client, "{}", { mode: 0o600 })
  fs.chmodSync(client, 0o600)
  return { base, store, client }
}
const envKeys = (root: string) =>
  fs
    .readFileSync(path.join(root, ".env"), "utf8")
    .split("\n")
    .map(l => l.split("=")[0])
    .filter(k => KEYS.includes(k))
const sources = (root: string, env: Record<string, string>) =>
  Object.fromEntries(
    (JSON.parse(run(root, ["env", "--json"], env).stdout).rows as { key: string; source: string | null }[])
      .filter(r => KEYS.includes(r.key))
      .map(r => [r.key, r.source])
  )

describe("cr-dt-012 p-google-setup-layers", () => {
  assertTempHome()

  test("both keys held in the user file: a plain dt setup google-workspace reads them and writes neither into .env", () => {
    const root = layeredWorkspace(["connectors-google-workspace"])
    const { store, client } = paths("g-user-")
    const home = userHome([`WORKSPACE_MCP_CREDENTIALS_DIR=${store}`, `GOOGLE_CLIENT_SECRET_PATH=${client}`])
    const before = fs.readFileSync(userFileOf(home), "utf8")
    const env = spawnEnv(home)
    const r = run(root, ["setup", "google-workspace", "--no-input"], env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.doesNotMatch(r.stdout, /record-settings — wrote \.env/, r.stdout)
    assert.deepEqual(envKeys(root), [], "a user-file value was copied into this workspace's .env")
    assert.deepEqual(sources(root, env), { WORKSPACE_MCP_CREDENTIALS_DIR: "user", GOOGLE_CLIENT_SECRET_PATH: "user" })
    assert.equal(fs.readFileSync(userFileOf(home), "utf8"), before, "the user file is unchanged")
    // the store the user file names reads configured: nothing asks for credentials_dir again
    assert.doesNotMatch(run(root, ["status"], env).stdout, /credential store missing|needs input: credentials_dir/)
  })

  test("both keys exported only in the shell: dt setup google-workspace writes neither into .env", () => {
    const root = layeredWorkspace(["connectors-google-workspace"])
    const { store, client } = paths("g-shell-")
    const env = spawnEnv(userHome(null), { WORKSPACE_MCP_CREDENTIALS_DIR: store, GOOGLE_CLIENT_SECRET_PATH: client })
    const r = run(root, ["setup", "google-workspace", "--no-input"], env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.doesNotMatch(r.stdout, /record-settings — wrote \.env/, r.stdout)
    assert.deepEqual(envKeys(root), [], "a shell value was copied into this workspace's .env")
  })

  test("a store the person gives with --input is written to this workspace's .env; the client file the user file holds is not", () => {
    const root = layeredWorkspace(["connectors-google-workspace"])
    const held = paths("g-held-")
    const given = paths("g-given-")
    const home = userHome([`WORKSPACE_MCP_CREDENTIALS_DIR=${held.store}`, `GOOGLE_CLIENT_SECRET_PATH=${held.client}`])
    const env = spawnEnv(home)
    const r = run(root, ["setup", "google-workspace", "--input", `credentials_dir=${given.store}`, "--no-input"], env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /record-settings — wrote \.env \(WORKSPACE_MCP_CREDENTIALS_DIR\)/, r.stdout)
    const text = fs.readFileSync(path.join(root, ".env"), "utf8")
    assert.match(
      text,
      new RegExp(`^WORKSPACE_MCP_CREDENTIALS_DIR=${given.store.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m")
    )
    assert.deepEqual(envKeys(root), ["WORKSPACE_MCP_CREDENTIALS_DIR"], "only the value the person gave is written")
    assert.deepEqual(sources(root, env), {
      WORKSPACE_MCP_CREDENTIALS_DIR: "workspace",
      GOOGLE_CLIENT_SECRET_PATH: "user",
    })
  })

  test("create-credential-store run under --allow machine: dt setup --json and its human output name the key, never the folder", () => {
    const root = layeredWorkspace(["connectors-google-workspace"])
    for (const [i, json] of [
      [1, true],
      [2, false],
    ] as const) {
      const parent = path.join(tempHome(`g-store-${i}-`), `OPATH-CREDS-${i}`)
      fs.mkdirSync(parent, { mode: 0o700 })
      const store = path.join(parent, "store")
      const env = spawnEnv(userHome([`WORKSPACE_MCP_CREDENTIALS_DIR=${store}`]))
      const r = run(
        root,
        ["setup", "google-workspace", "--allow", "machine", "--no-input", ...(json ? ["--json"] : [])],
        env
      )
      assert.equal(r.status, 0, r.stdout + r.stderr)
      assert.ok(fs.existsSync(store), "the store was created")
      const out = r.stdout + r.stderr
      assert.ok(
        !out.includes(`OPATH-CREDS-${i}`),
        `${json ? "--json" : "human"}: the store's folder was printed\n${out}`
      )
      if (json) {
        const applied = (JSON.parse(r.stdout).units ?? JSON.parse(r.stdout).results ?? [JSON.parse(r.stdout)])
          .flatMap((u: { applied?: unknown[] }) => u.applied ?? [])
          .find((a: { id: string }) => a.id === "create-credential-store")
        assert.ok(applied, r.stdout)
        assert.match(applied.message, /WORKSPACE_MCP_CREDENTIALS_DIR/)
      } else assert.match(r.stdout, /create-credential-store — created the folder WORKSPACE_MCP_CREDENTIALS_DIR names/)
      assert.deepEqual(envKeys(root), [], "the user file's store was copied into this workspace's .env")
    }
  })
})
