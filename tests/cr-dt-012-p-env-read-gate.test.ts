// cr-dt-012 p-env-read-gate: the modules repository's gate (scripts/check-env-reads.ts, run by npm test before any
// suite) fails when the shipped source of any first-party package opens .env itself. On this tree it exits 0, with
// docker-workspaces' host file its one exemption; on a planted package that reads .env — a TypeScript join, a
// string ending in /.env, a shell sed, a dotenv import — it exits 1 and names each file and line. Tests and docs
// are outside the scan set, by folder, and a hit in a shipped file is never exempt by pattern.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { EXEMPT, findEnvReads, scanSet } from "../scripts/check-env-reads.ts"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const GATE = path.join(ROOT, "scripts", "check-env-reads.ts")
const made: string[] = []
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true })
})
const gate = (...args: string[]) => spawnSync(process.execPath, [GATE, ...args], { cwd: ROOT, encoding: "utf8" })

test("on this tree the gate exits 0, and its one exemption is docker-workspaces' host file", () => {
  const r = gate()
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.match(r.stdout, /no first-party package opens \.env itself/)
  assert.deepEqual(
    EXEMPT.map(x => x.file),
    ["modules/docker-workspaces/src/containers.ts"]
  )
  assert.match(EXEMPT[0].reason, /not a workspace \.env/)
  assert.deepEqual(findEnvReads(ROOT), [])
})

test("the scan set is every package's shipped source: lib, src, bin, skills and scripts, never test/ or docs/", () => {
  const set = scanSet(ROOT)
  assert.ok(set.includes("modules/connectors-macos/lib/voiceMemos/folder.ts"), "connectors-macos' readers are scanned")
  assert.ok(set.includes("modules/connectors-macos/bin/voice-memos-step.ts"))
  assert.ok(set.includes("modules/connectors-google-workspace/skills/fetching-meetings/bin/gcal.mts"))
  assert.ok(set.includes("modules/perspective/skills/running-retrospectives/lib/workspace.mts"))
  assert.ok(set.includes("modules/proofs/src/prove.ts"))
  assert.ok(!set.some(f => /\/(test|docs|dist|node_modules|fixtures)\//.test(f)), "no test, doc or build file")
})

test("a planted package that reads .env makes the gate exit 1, naming each file and line", () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-env-gate-")))
  made.push(repo)
  const put = (rel: string, text: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true })
    fs.writeFileSync(path.join(repo, rel), text, { mode })
  }
  put(
    "modules/planted/lib/reader.ts",
    'import fs from "node:fs"\nimport path from "node:path"\nexport const read = (root: string) => fs.readFileSync(path.join(root, ".env"), "utf8")\n'
  )
  put("modules/planted/skills/s/bin/tool.mts", "const file = `${process.cwd()}/.env`\nexport default file\n")
  put("modules/planted/bin/tool", '#!/bin/bash\nV="$(sed -n "s/^KEY=//p" "$ROOT/.env")"\n', 0o755)
  put("modules/planted/src/load.js", 'import "dotenv/config"\n')
  put("modules/planted/lib/comment.ts", '// path.join(root, ".env") in a comment is not a read\nexport {}\n')
  put("modules/planted/test/reads.test.ts", 'import fs from "node:fs"\nfs.readFileSync(".env")\n')
  put("modules/planted/docs/history.ts", 'fs.readFileSync(path.join(root, ".env"))\n')
  put(
    "modules/docker-workspaces/src/containers.ts",
    'const host = path.join(hostDir(), ".env")\nconst ws = path.join(root, ".env")\n'
  )
  const r = gate("--root", repo)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  const named = r.stderr
  assert.match(named, /modules\/planted\/lib\/reader\.ts:3 /)
  assert.match(named, /modules\/planted\/skills\/s\/bin\/tool\.mts:1 /)
  assert.match(named, /modules\/planted\/bin\/tool:2 /)
  assert.match(named, /modules\/planted\/src\/load\.js:1 /)
  assert.match(
    named,
    /modules\/docker-workspaces\/src\/containers\.ts:2 /,
    "a workspace read in the exempt file is a hit"
  )
  assert.doesNotMatch(named, /containers\.ts:1 /, "the host file is the one exemption")
  assert.doesNotMatch(named, /comment\.ts|reads\.test\.ts|history\.ts/)
  assert.equal(findEnvReads(repo).length, 5)
})

// code review round 1, finding gate-misses-indirect-env-opens: five ordinary ways of opening a workspace .env that
// the first patterns passed. Each is planted in a file of its own, and each must make the gate exit 1, named by file
// and line; a label or a list of file names that holds ".env" without opening it stays clean.
test("the five indirect opens — a shell variable, a named constant, process.loadEnvFile, --env-file and a path.sep template — each make the gate exit 1", () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-env-gate-indirect-")))
  made.push(repo)
  const put = (rel: string, text: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true })
    fs.writeFileSync(path.join(repo, rel), text, { mode })
  }
  // 1. the path built into a shell variable, read on a later line
  put("modules/planted/bin/tool", '#!/bin/bash\nENVF="$ROOT/.env"\nV="$(sed -n "s/^KEY=//p" "$ENVF")"\n', 0o755)
  // 2. a named constant joined later
  put(
    "modules/planted/lib/constant.ts",
    'import fs from "node:fs"\nimport path from "node:path"\nconst ENV_FILE = ".env"\nexport const read = (root: string) =>\n  fs.readFileSync(path.join(root, ENV_FILE), "utf8")\n'
  )
  // 3. Node's own loader, which reads ./.env
  put("modules/planted/lib/loader.ts", "export const load = () => {\n  process.loadEnvFile()\n}\n")
  // 4. a spawned node told to load .env
  put(
    "modules/planted/lib/spawned.ts",
    'import { spawnSync } from "node:child_process"\nexport const run = (root: string) =>\n  spawnSync(process.execPath, ["--env-file=.env", "x.js"], { cwd: root })\n'
  )
  // 5. a template joined with path.sep
  put(
    "modules/planted/lib/sep.ts",
    'import fs from "node:fs"\nimport path from "node:path"\nexport const read = (root: string) => fs.readFileSync(`${root}${path.sep}.env`, "utf8")\n'
  )
  // not reads: a label for the layer, a list of credential file names, a message naming the file
  put(
    "modules/planted/lib/labels.ts",
    'export const SOURCE = { shell: "environment", workspace: ".env", user: "user file" }\nexport const SECRET_FILES = new Set([".env", ".npmrc"])\nexport const hint = "set it in this workspace\'s .env"\n'
  )
  put("modules/planted/bin/hint", '#!/bin/bash\necho "set INBOX_FOLDERS in this workspace\'s .env"\n', 0o755)
  const r = gate("--root", repo)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  const named = r.stderr
  assert.match(named, /modules\/planted\/bin\/tool:2 /, "the shell variable that builds the path")
  assert.match(named, /modules\/planted\/lib\/constant\.ts:5 /, "the join of the named constant")
  assert.match(named, /modules\/planted\/lib\/loader\.ts:2 /, "process.loadEnvFile()")
  assert.match(named, /modules\/planted\/lib\/spawned\.ts:3 /, "--env-file=.env")
  assert.match(named, /modules\/planted\/lib\/sep\.ts:3 /, "the path.sep template")
  assert.doesNotMatch(named, /labels\.ts|bin\/hint/, "a label, a list of names and a message are not reads")
})
