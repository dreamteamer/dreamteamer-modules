// cr-dt-012 p-google-cli-reads-layers (code review round 1, finding google-cli-reads-process-only): with
// GOOGLE_CLIENT_SECRET_PATH and WORKSPACE_MCP_CREDENTIALS_DIR held only in the user file (and exported empty in the
// shell, which is unset — ENV D4), `dt google-setup inspect`, the plan's copied `apply create-credential-store`
// command and `dt-google` read them as dt status does: a non-empty process value first, then the engine's layered
// reader. No Google call, no browser and no uvx: dt-google runs its local verbs only (whoami, doctor).
//
// The copied apply command is run through the extension's own `google-setup` verb, in this process, with the
// workspace handed as the engine hands it: the engine's CLI takes `--workspace` as its own global flag, so the
// printed command cannot reach the verb whole through `dt` (a defect of its own, filed as an rnd/issues record and
// outside this request), and the run here is the verb the alias calls, over the same activation wiring.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { assertTempHome, tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, withHome } from "../../../tests/helpers/layered.ts"
import activate from "../lib/activate.ts"

after(cleanup)

describe("cr-dt-012 p-google-cli-reads-layers", () => {
  assertTempHome()
  const root = layeredWorkspace(["connectors-google-workspace"])
  const base = tempHome("g-cli-")
  const store = path.join(base, "store")
  fs.mkdirSync(store, { mode: 0o700 })
  fs.writeFileSync(path.join(store, "dana@northwind.example.json"), "{}", { mode: 0o600 })
  const client = path.join(base, "client.json")
  fs.writeFileSync(client, "{}", { mode: 0o600 })
  fs.chmodSync(client, 0o600)
  const home = userHome([`GOOGLE_CLIENT_SECRET_PATH=${client}`, `WORKSPACE_MCP_CREDENTIALS_DIR=${store}`])
  const env = spawnEnv(home) // both keys exported empty: unset, so the user file answers
  const dtGoogle = path.join(
    root,
    "node_modules",
    "@dreamteamer",
    "connectors-google-workspace",
    "dist",
    "bin",
    "google.js"
  )

  test("the fixture: dt status reads the OAuth client and the store as configured", () => {
    assert.equal(env.GOOGLE_CLIENT_SECRET_PATH, "")
    const s = run(root, ["status"], env)
    assert.doesNotMatch(s.stdout, /OAuth client file missing|credential store missing/i, s.stdout)
  })

  test("dt google-setup inspect --json reads both keys from the user file", () => {
    const r = run(root, ["google-setup", "inspect", "--json"], env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    const by = Object.fromEntries(
      (JSON.parse(r.stdout).checks as { id: string; status: string }[]).map(c => [c.id, c.status])
    )
    assert.equal(by["google.client-config"], "configured", r.stdout)
    assert.equal(by["google.credential-store"], "configured", r.stdout)
    assert.ok(!r.stdout.includes(client), "the client file's path was printed")
  })

  test("the plan's apply create-credential-store command, copied as printed, reads the user file's store", () => {
    const fresh = path.join(tempHome("g-cli-fresh-"), "store")
    const freshHome = userHome([`GOOGLE_CLIENT_SECRET_PATH=${client}`, `WORKSPACE_MCP_CREDENTIALS_DIR=${fresh}`])
    const freshEnv = spawnEnv(freshHome)
    const p = run(root, ["google-setup", "plan", "--json"], freshEnv)
    assert.equal(p.status, 0, p.stdout + p.stderr)
    const create = (JSON.parse(p.stdout).actions as { id: string; state: string; command?: string[] }[]).find(
      a => a.id === "create-credential-store"
    )
    assert.equal(create?.state, "ready", p.stdout)
    assert.ok(create.command, p.stdout)
    // the printed command is `npx dreamteamer google-setup apply …`: the same words after the verb, handed to the verb
    const words = create.command.slice(create.command.indexOf("google-setup") + 1)
    const code = withHome(freshHome, () => activate().commands["google-setup"].run({ root }, words))
    assert.equal(code, 0, "the apply refused (its message is above)")
    assert.ok(fs.existsSync(fresh), "the store the user file names was created")
  })

  test("dt-google whoami and doctor read both keys from the user file", () => {
    const who = spawnSync(process.execPath, [dtGoogle, "whoami"], { cwd: root, encoding: "utf8", env })
    assert.equal(who.status, 0, who.stdout + who.stderr)
    assert.deepEqual(
      JSON.parse(who.stdout).accounts.map((a: { account: string }) => a.account),
      ["dana@northwind.example"]
    )
    const doc = spawnSync(process.execPath, [dtGoogle, "doctor", "--json"], { cwd: root, encoding: "utf8", env })
    assert.doesNotMatch(doc.stdout + doc.stderr, /must be an absolute local path|missing or unreadable/, doc.stdout)
    assert.ok(!(doc.stdout + doc.stderr).includes(client), "the client file's path was printed")
  })
})
