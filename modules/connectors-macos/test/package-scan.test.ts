// line 19 (cr-modules-020, spec 19): nothing in the published package names a real person, company, memo title or
// home path, the helper binary included. The repository's leak gate (tests/leak-gate.test.ts) reads the source and
// skips every module's dist/; this test reads what npm would publish: the module is packed into a temporary folder,
// the tarball unpacked, and every file scanned with the leak gate's public rules — a text file as its lines, a
// binary file (the helper) as `strings -a` prints it. A hit is reported as file and rule, never as the matched text.
//
// The private half of the gate (client and colleague names) is not here: shipping that list would publish it.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHmac } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { cleanupSandboxes } from "./helpers.ts"
import { packed, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)
const made: string[] = []
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true })
})
const tempDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dt-voice-memos-scan-"))
  made.push(d)
  return d
}

// The leak gate's public rules (tests/leak-gate.test.ts), the same expressions. Vault names are assembled, as there,
// so this file is not itself a hit for the pre-commit hook.
const VAULT = new RegExp(`\\b(${["gk-" + "brain", "hq[23]", "dt-" + "hq"].join("|")})\\b`, "i")
const SALT = "dreamteamer-modules leak-gate deny-list v1"
const DENY = new Set([
  "8476b4b054a7438eff67301c67a7352e95f9aadb4da14c40301c0c7f8db2c740",
  "5183307fe779336d34251d79016de822d9e588d5f24d2b914169a4cba6f1a173",
  "4d92dd45229cd43301de0723b4806dfc4547dcabe47fab90db3516d8f9236498",
])
const denied = (line: string) =>
  (line.toLowerCase().match(/[a-z]+/g) ?? []).some(w => DENY.has(createHmac("sha256", SALT).update(w).digest("hex")))
const RULES: Record<string, (line: string) => boolean> = {
  "source-vault name": l => VAULT.test(l),
  "a deny-listed name": denied,
  "machine path": l => /\/Users\/(?!someone\b|me\b|x\b)[A-Za-z]/.test(l),
  "home path": l => /\/home\/[A-Za-z]/.test(l),
  "real-looking address": l =>
    !/git@github\.com/.test(l) &&
    /(?<!git)\b(?!git@)[A-Za-z0-9._%+-]+@(?!(?:[a-z0-9-]+\.)*(?:example|example\.(?:com|org|net|invalid)|users\.noreply\.github\.com|gmail\.example)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|io|co\.il|net|org|dev|ai)\b/i.test(
      l
    ),
  "credential shape": l =>
    /sk-ant-[A-Za-z0-9_-]{20}|sk-[A-Za-z0-9]{32}|ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[0-9A-Za-z-]{10,}|glpat-[0-9A-Za-z_-]{20}|npm_[A-Za-z0-9]{36}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(
      l
    ),
  Hebrew: l => /[\u0590-\u05FF]/.test(l),
}

const isBinary = (buf: Buffer) => buf.subarray(0, 8192).includes(0)

/** Every file of an unpacked folder, relative. */
const walk = (dir: string, base = dir): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(e =>
      e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]
    )

/** Unpack a tarball and scan every file: `<file>: <rule>` per hit, and how many files were binary. */
function scan(tarball: string): { files: string[]; binaries: string[]; hits: string[] } {
  const dir = tempDir()
  execFileSync("tar", ["-xzf", tarball, "-C", dir])
  const files = walk(dir)
  const binaries: string[] = []
  const hits: string[] = []
  for (const rel of files) {
    const file = path.join(dir, rel)
    const buf = fs.readFileSync(file)
    let text: string
    if (isBinary(buf)) {
      binaries.push(rel)
      const s = spawnSync("strings", ["-a", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      assert.equal(s.status, 0, `strings could not read ${rel}`)
      text = s.stdout
    } else text = buf.toString("utf8")
    for (const line of text.split("\n"))
      for (const [rule, hit] of Object.entries(RULES)) if (hit(line)) hits.push(`${rel}: ${rule}`)
  }
  return { files, binaries, hits: [...new Set(hits)] }
}

test("line 19: every file of the packed package, the helper's strings included, is clean of the leak gate's rules", () => {
  const { files, binaries, hits } = scan(packed("connectors-macos"))
  assert.ok(files.length > 20, `the tarball held ${files.length} files`)
  assert.ok(files.includes(path.join("package", "dist", "bin", "dt-voice-memos.js")), "the build is not in the pack")
  assert.deepEqual(binaries, [path.join("package", "helper", "dt-voice-memos-helper")], "the one binary is the helper")
  assert.deepEqual(hits, [])
})

test("line 19: the scan finds a home path in a text file and a credential in a binary file's strings", () => {
  const dir = tempDir()
  const pkg = path.join(dir, "package")
  fs.mkdirSync(path.join(pkg, "helper"), { recursive: true })
  fs.writeFileSync(path.join(pkg, "README.md"), "a path: /Users/" + "alice/Library\n")
  const secret = "sk-ant-" + "a".repeat(24)
  fs.writeFileSync(
    path.join(pkg, "helper", "bin"),
    Buffer.concat([Buffer.from([0, 1, 2, 3, 0, 0, 0, 0]), Buffer.from(`\0${secret}\0`)])
  )
  fs.writeFileSync(path.join(pkg, "notes.txt"), "/home/" + "bob/x\n")
  const tgz = path.join(tempDir(), "planted.tgz")
  execFileSync("tar", ["-czf", tgz, "-C", dir, "package"])
  const { binaries, hits } = scan(tgz)
  assert.deepEqual(binaries, [path.join("package", "helper", "bin")])
  assert.deepEqual(hits.sort(), [
    `${path.join("package", "README.md")}: machine path`,
    `${path.join("package", "helper", "bin")}: credential shape`,
    `${path.join("package", "notes.txt")}: home path`,
  ])
})
