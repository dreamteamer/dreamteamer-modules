// cr-dt-012 p-perspective-and-proofs-layered: perspective's readEnv() and proofs' envKeys see a key held only in the
// user file, through the engine's layered reader. And an empty export in the shell does not hide the user file's
// value from perspective's render and templatize (ENV D4, the plan review's perspective-empty-export finding).
// The perspective half runs the installed, built skill library in a throwaway workspace; the proofs half binds the
// engine under test and reads keys for a workspace with no .env at all.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import * as engine from "dreamteamer"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, withHome } from "../../../tests/helpers/layered.ts"
import { bind } from "../../proofs/src/engine.ts"
import { envKeys, resolveRequires } from "../../proofs/src/prove.ts"

after(cleanup)

test("perspective's readEnv sees a key held only in the user file, and an empty export does not hide it", () => {
  const root = layeredWorkspace(["perspective"])
  const files = tempHome("files-")
  const repos = tempHome("repos-")
  const home = userHome([
    `FILES_FOLDER=${files}`,
    `REPOS_FOLDER=${repos}`,
    "CR_DT_012_ONLY_IN_USER_FILE=from-the-user-file",
  ])
  const lib = path.join(
    root,
    "node_modules",
    "@dreamteamer",
    "perspective",
    "dist",
    "skills",
    "running-retrospectives",
    "lib",
    "workspace.mjs"
  )
  assert.ok(fs.existsSync(lib), "the built skill library is installed")
  const probe = `
const w = await import(${JSON.stringify(pathToFileURL(lib).href)})
const env = w.readEnv()
console.log(JSON.stringify({
  only: env.CR_DT_012_ONLY_IN_USER_FILE ?? null,
  rendered: w.render("\${env:FILES_FOLDER}/notes"),
  templated: w.templatize(${JSON.stringify(path.join(repos, "project"))}),
}))`
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: root,
    encoding: "utf8",
    env: spawnEnv(home, { FILES_FOLDER: "", REPOS_FOLDER: "" }),
  })
  assert.equal(r.status, 0, r.stderr)
  const got = JSON.parse(r.stdout)
  assert.equal(got.only, "from-the-user-file")
  assert.equal(got.rendered, path.join(files, "notes"))
  assert.equal(got.templated, "${env:REPOS_FOLDER}/project")
})

test("proofs' envKeys sees a key held only in the user file, and resolveRequires is met by it", () => {
  bind(engine as never)
  const root = tempHome("proof-ws-")
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "proof-ws", private: true }))
  const home = userHome(["CR_DT_012_PROOF_KEY=held"])
  const keys = withHome(home, () => envKeys(root))
  assert.ok(keys.has("CR_DT_012_PROOF_KEY"))
  const met = withHome(home, () => resolveRequires({ root } as never, { env: ["CR_DT_012_PROOF_KEY"] }))
  assert.equal(met.ok, true, JSON.stringify(met))
  const none = withHome(userHome(null), () => envKeys(root))
  assert.ok(!none.has("CR_DT_012_PROOF_KEY"))
})
