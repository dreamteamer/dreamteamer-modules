// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h6-helper-rebuilt-after-grant).
//
// A synthetic helper in a sandboxed home and a last-run note whose checksum matches it; then the helper's bytes are
// replaced, as a rebuild or a re-sign would. The access item never reads ready, and the owner's instruction names
// voice-memos-helper and says to switch it off and on. With a helper present, `dt setup macos-voice-memos --item
// voice-memos-helper --allow machine` leaves build-helper done (or refuses), and the stand-in build tools are never
// called. Written by the test stage from the record's steps and expected; the builder never read it.
//
// Every home and helper is a sandbox under the system temp folder. swiftc, codesign, sqlite3 and launchctl on PATH
// are stand-ins that record their calls and do nothing: no real helper is built, signed or started, and no grant,
// launchd job or Voice Memos store is touched. No --authorize.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { sandbox, cleanupSandboxes } from "../../modules/connectors-macos/test/helpers.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

const ACCESS = "env/voice-memos-helper-disk-access"
const sha = (f: string) => createHash("sha256").update(fs.readFileSync(f)).digest("hex")

test(
  "cr-dt-011 hm6-helper-rebuilt-after-grant: a helper changed since its proving run leaves access not ready, and build-helper never rebuilds",
  { skip: process.platform !== "darwin" && "the connector's items are macOS only" },
  () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const sb = sandbox()
    const bin = path.join(sb.dir, "bin")
    fs.mkdirSync(bin)
    const calls = path.join(sb.dir, "tool.calls")
    for (const name of ["swiftc", "codesign", "sqlite3", "launchctl"])
      fs.writeFileSync(
        path.join(bin, name),
        `#!/bin/sh\necho "${name} $@" >> "${calls}"\ncase "$1" in -dv) echo "CodeDirectory v=20500 size=348 flags=0x10002(adhoc,runtime) hashes=4+2" >&2;; esac\nexit 0\n`,
        { mode: 0o755 }
      )
    const env = {
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: sb.home,
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    }
    assert.ok(sb.helper.startsWith(sb.home), "the helper is the sandbox's, at the default path under its home")
    const compiled = run(root, ["compile"], env)
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)

    fs.mkdirSync(sb.helperDir, { recursive: true })
    fs.writeFileSync(sb.helper, "synthetic helper, first build\n", { mode: 0o755 })
    fs.mkdirSync(path.dirname(sb.lastRun), { recursive: true })
    fs.writeFileSync(
      sb.lastRun,
      JSON.stringify({
        at: new Date(Date.now() - 60_000).toISOString(),
        outcome: "ok",
        dry_run: true,
        exit: 0,
        helper_sha256: sha(sb.helper),
      })
    )
    const state = () => {
      const g = run(root, ["get", ACCESS, "--json"], env)
      assert.equal(g.status, 0, g.stderr)
      return JSON.parse(g.stdout)
    }
    assert.equal(state().state, "ready", "the note proves this helper before it changes")

    // rebuilt or re-signed: other bytes at the same path
    fs.writeFileSync(sb.helper, "synthetic helper, rebuilt\n", { mode: 0o755 })
    const after = state()
    assert.ok(
      ["unverified", "no-evidence"].includes(after.state),
      `the access item reads ${after.state} (${after.detail})`
    )
    const doctor = run(root, ["doctor"], env)
    const row = doctor.stdout.split("\n").find(l => /Voice Memos access/.test(l)) ?? ""
    assert.doesNotMatch(row, /^ {2}✔/, row)

    const owner = run(
      root,
      ["setup", "macos-voice-memos", "--item", "voice-memos-helper-disk-access", "--no-input", "--json"],
      env
    )
    assert.equal(owner.status, 0, owner.stderr)
    const unit = JSON.parse(owner.stdout).units.find((u: any) => u.id === "macos-voice-memos")
    const entry = (unit?.pending ?? []).find((a: any) => a.id === "item:voice-memos-helper-disk-access")
    assert.ok(entry, `the owner's act is listed:\n${owner.stdout}`)
    assert.match(entry.reason ?? "", /voice-memos-helper/)
    assert.match(entry.reason ?? "", /switch it off and on/)
    const programs = (entry.reason.match(/switch on (\S+?),/g) ?? []).map((m: string) => m.slice(10, -1))
    assert.deepEqual(programs, ["voice-memos-helper"], entry.reason)

    fs.rmSync(calls, { force: true })
    const build = run(
      root,
      ["setup", "macos-voice-memos", "--item", "voice-memos-helper", "--allow", "machine", "--no-input"],
      env
    )
    const said = build.stdout + build.stderr
    assert.doesNotMatch(said, /✔ build-helper/, said)
    assert.ok(
      !fs.existsSync(calls) || !/swiftc|codesign -s|codesign --sign/.test(fs.readFileSync(calls, "utf8")),
      `a build tool was called:\n${fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : ""}`
    )
    assert.equal(fs.readFileSync(sb.helper, "utf8"), "synthetic helper, rebuilt\n", "the helper was not built over")
  }
)
