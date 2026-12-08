// cr-dt-012 p-asana-pat-secret (code review round 1, finding asana-pat-not-declared-secret): perspective declares
// ASANA_PAT, a personal access token, `secret: true` as an object entry in its dreamteamer.env. The engine reads the
// entry (envDeclarations over manifestKeys, isSecret), so every rule cr-dt-012 gives a secret applies to it:
// `dt env set ASANA_PAT=<token>` on a command line exits 2 and writes nothing; `dt env set ASANA_PAT` with no terminal
// exits 3; `dt setup perspective --input asana_pat=<token>` exits 2; and dt status never tells anyone to pass it with
// --input. A token the user file already holds is not copied into this workspace's .env by a plain dt setup
// (ENV D16). Everything runs in a throwaway workspace and a home of its own under DT_TEST_HOME; no Asana call.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { assertTempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, userFileOf } from "../../../tests/helpers/layered.ts"

after(cleanup)

const TOKEN = "asana-probe-token-7731"

describe("cr-dt-012 p-asana-pat-secret", () => {
  assertTempHome()
  const root = layeredWorkspace(["perspective"])
  const envFile = path.join(root, ".env")
  const holds = (file: string) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(TOKEN)

  test("perspective's package.json declares ASANA_PAT as an object entry with secret: true, and the engine reads it", async () => {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    assert.deepEqual(
      pkg.dreamteamer.env.find((e: unknown) => typeof e === "object" && (e as { name?: string }).name === "ASANA_PAT")
        ?.secret,
      true
    )
    assert.ok(!pkg.dreamteamer.env.includes("ASANA_PAT"), "no plain string entry beside the object")
    const dt = createRequire(path.join(root, "package.json"))("dreamteamer")
    const ws = await dt.openWorkspace(root)
    const decls = dt.envDeclarations(ws).get("ASANA_PAT")
    assert.ok(decls?.length, "the engine finds a declaration of ASANA_PAT")
    assert.equal(dt.isSecret("ASANA_PAT", decls), true, "the engine reads the object entry's secret: true")
    const listed = run(root, ["env", "--json"], spawnEnv(userHome(null)))
    assert.equal(listed.status, 0, listed.stderr)
    const row = JSON.parse(listed.stdout).rows.find((r: { key: string }) => r.key === "ASANA_PAT")
    assert.equal(row.secret, true, JSON.stringify(row))
  })

  test("dt env set ASANA_PAT=<token> on a command line exits 2 and writes nothing", () => {
    const home = userHome(null)
    for (const where of [[], ["--workspace"]]) {
      const r = run(root, ["env", "set", `ASANA_PAT=${TOKEN}`, ...where], spawnEnv(home))
      assert.equal(r.status, 2, r.stdout + r.stderr)
      assert.match(r.stdout + r.stderr, /ASANA_PAT is a secret/)
      assert.ok(!(r.stdout + r.stderr).includes(TOKEN), "the refusal printed the token")
    }
    assert.ok(!holds(envFile) && !holds(userFileOf(home)), "the token was written")
  })

  test("dt env set ASANA_PAT with no terminal exits 3 and writes nothing", () => {
    const home = userHome(null)
    const r = run(root, ["env", "set", "ASANA_PAT"], spawnEnv(home))
    assert.equal(r.status, 3, r.stdout + r.stderr)
    assert.ok(!fs.existsSync(userFileOf(home)) || !/^ASANA_PAT=/m.test(fs.readFileSync(userFileOf(home), "utf8")))
  })

  test("dt setup perspective --input asana_pat=<token> exits 2 and writes nothing", () => {
    const r = run(
      root,
      ["setup", "perspective", "--input", `asana_pat=${TOKEN}`, "--no-input"],
      spawnEnv(userHome(null))
    )
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.ok(!(r.stdout + r.stderr).includes(TOKEN))
    assert.ok(!holds(envFile))
  })

  test("dt status names dt env set ASANA_PAT, never --input", () => {
    const r = run(root, ["status"], spawnEnv(userHome(null)))
    assert.match(r.stdout, /perspective\s+configured\s+ASANA_PAT missing\s+→ dt env set ASANA_PAT/, r.stdout)
    assert.doesNotMatch(r.stdout + r.stderr, /--input asana_pat/)
  })

  test("a token the user file holds reads ready, and a plain dt setup perspective never copies it into .env", () => {
    const home = userHome([`ASANA_PAT=${TOKEN}`])
    const before = fs.readFileSync(userFileOf(home), "utf8")
    const s = run(root, ["setup", "perspective", "--no-input"], spawnEnv(home))
    assert.equal(s.status, 0, s.stdout + s.stderr)
    assert.ok(!(s.stdout + s.stderr).includes(TOKEN))
    assert.ok(!holds(envFile), "the user file's token was copied into this workspace's .env")
    assert.equal(fs.readFileSync(userFileOf(home), "utf8"), before)
    const status = run(root, ["status"], spawnEnv(home)).stdout
    assert.match(status, /perspective\s+ready/, status)
    assert.doesNotMatch(status, /ASANA_PAT missing/, status)
    assert.ok(!status.includes(TOKEN))
  })
})
