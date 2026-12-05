// cr-dt-012 p-li-workspace-under-space (code review round 1, finding li-script-folder-percent-encoded): li.mjs finds
// its workspace from its own folder when the current folder is outside every workspace, and that lookup holds for a
// workspace under a folder whose name has a space ('My Projects'). The script's folder is read with fileURLToPath,
// never URL.pathname, which keeps '%20'. A stand-in docker answers the handshake; no browser, no LinkedIn call.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { assertTempHome, tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../../../tests/helpers/layered.ts"

const moved: string[] = []
after(() => {
  for (const d of moved) fs.rmSync(d, { recursive: true, force: true })
  cleanup()
})

test("li.mjs run from outside every workspace finds its own workspace under 'My Projects' and reads LINKEDIN_USER_AGENT", () => {
  assertTempHome()
  const built = layeredWorkspace(["connectors-linkedin"])
  const parent = path.join(tempHome("spaced-"), "My Projects")
  fs.mkdirSync(parent, { recursive: true })
  const root = path.join(parent, "acme")
  fs.renameSync(built, root)
  moved.push(path.dirname(parent))
  const home = userHome(["LINKEDIN_USER_AGENT=Mozilla/5.0 (spaced agent)"])
  fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true }) // the profile a login left
  const bin = tempHome("li-bin-")
  const argsFile = path.join(bin, "docker-args.json")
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
  // a current folder above which no package-lock.json lies: only the script's own folder can name the workspace
  const elsewhere = tempHome("elsewhere-")
  for (let d = elsewhere; path.dirname(d) !== d; d = path.dirname(d))
    assert.ok(!fs.existsSync(path.join(d, "package-lock.json")), `a lock file above the current folder: ${d}`)
  const r = spawnSync(
    process.execPath,
    [
      path.join(root, ".dreamteamer", "skills", "scraping-contacts", "bin", "li.mjs"),
      "get_person_profile",
      '{"linkedin_username":"dana-oren"}',
    ],
    {
      cwd: elsewhere,
      encoding: "utf8",
      timeout: 60_000,
      env: spawnEnv(home, { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` }),
    }
  )
  assert.doesNotMatch(r.stderr, /no workspace above/, r.stderr)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const args: string[] = JSON.parse(fs.readFileSync(argsFile, "utf8"))
  assert.ok(args.includes("USER_AGENT=Mozilla/5.0 (spaced agent)"), JSON.stringify(args))
})
