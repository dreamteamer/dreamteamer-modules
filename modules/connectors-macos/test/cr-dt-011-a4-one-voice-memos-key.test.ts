// cr-dt-011-a4-one-voice-memos-key: `dt setup macos-voice-memos --item <one of two VOICE_MEMOS items> --input
// <key>=<value>` writes that key and not the other's; `dt next` then reads /setup:run done for that item; and the
// command's body names that call.
//
// A throwaway workspace and a sandboxed home under the system temp folder; PATH holds no swiftc, so build-helper
// cannot run even if it were named, and --item names only the key's item. No --allow, no --authorize, no grant.
// The two items are VOICE_MEMOS_INBOX and VOICE_MEMOS_STATE, each judged by its own unit check (test-stage fix
// pass): set to an existing folder it reads ready, which is what /setup:run's done reads.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sandbox, cleanupSandboxes } from "./helpers.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

describe(
  "cr-dt-011 a4: one VOICE_MEMOS item, one key",
  { skip: process.platform !== "darwin" && "the connector's items are macOS only" },
  () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const sb = sandbox()
    const bin = path.join(sb.dir, "bin")
    fs.mkdirSync(bin)
    for (const name of ["sqlite3", "launchctl", "codesign"])
      fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    // the sandbox's home and nothing else: no VOICE_MEMOS_* variable of the process answers a probe, so what the
    // items read is the workspace .env alone (the unit reads only the home, which is the sandbox's)
    assert.ok(sb.home.startsWith(path.dirname(sb.dir)), "the home is the sandbox's")
    const env = {
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: sb.home,
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    }
    const envFile = () =>
      fs.existsSync(path.join(root, ".env")) ? fs.readFileSync(path.join(root, ".env"), "utf8") : ""
    const ITEM = "env-setup-items/connectors-macos/voice-memos-inbox"
    const item = () => {
      const r = run(root, ["get", ITEM, "--json"], env)
      assert.equal(r.status, 0, r.stderr)
      return JSON.parse(r.stdout)
    }

    test("compiled: the two items are listed, and neither key is in .env", () => {
      const compiled = run(root, ["compile"], env)
      assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
      const listed = run(root, ["list", "env-setup-items"], env)
      assert.equal(listed.status, 0, listed.stderr)
      assert.match(listed.stdout, /connectors-macos\/voice-memos-inbox/)
      assert.match(listed.stdout, /connectors-macos\/voice-memos-state/)
      assert.doesNotMatch(envFile(), /^VOICE_MEMOS_(INBOX|STATE)=/m)
      assert.match(item().detail, /^VOICE_MEMOS_INBOX unset; falls back to/)
    })

    test("--item voice-memos-inbox --input VOICE_MEMOS_INBOX=… writes that key and not voice-memos-state's", () => {
      const before = envFile()
      const r = run(
        root,
        [
          "setup",
          "macos-voice-memos",
          "--item",
          "voice-memos-inbox",
          "--input",
          `VOICE_MEMOS_INBOX=${sb.inbox}`,
          "--no-input",
        ],
        env
      )
      assert.notEqual(r.status, null, r.stderr)
      const out = r.stdout + r.stderr
      assert.match(out, /✔ item:voice-memos-inbox — wrote \.env \(VOICE_MEMOS_INBOX\)/)
      assert.ok(!out.includes(sb.inbox), "the value is not printed")
      assert.doesNotMatch(out, /✔ build-helper/, "nothing else ran")
      const after = envFile()
      assert.ok(
        after.split("\n").some(l => l.replace(/"/g, "") === `VOICE_MEMOS_INBOX=${sb.inbox}`),
        after
      )
      const added = after
        .split("\n")
        .filter(l => l && !before.split("\n").includes(l))
        .map(l => l.split("=")[0])
      assert.deepEqual(added, ["VOICE_MEMOS_INBOX"], `only that key was added:\n${after}`)
      assert.doesNotMatch(after, /^VOICE_MEMOS_STATE=/m, "the other item's key is not written")
      assert.equal(item().state, "ready")
      assert.equal(
        item().detail,
        "VOICE_MEMOS_INBOX set, and the folder exists",
        "the item now reads the key from .env, by its key and never its value"
      )
    })

    test("dt next on the item then reads /setup:run done", () => {
      const r = run(root, ["next", ITEM], env)
      assert.equal(r.status, 0, r.stderr)
      const line = r.stdout.split("\n").find(l => l.includes("setup/run") || l.includes("setup:run"))
      assert.ok(line, `dt next names no /setup:run:\n${r.stdout}`)
      assert.match(line, /\bdone\b/, r.stdout)
    })

    test("the command's body names that call", () => {
      const body = ["setup/run.command.md", "setup/run.md"]
        .flatMap(f => [path.join(root, ".dreamteamer", "commands", f), path.join(root, ".claude", "commands", f)])
        .find(f => fs.existsSync(f))
      assert.ok(body, "the compiled /setup:run command is not in the workspace")
      const text = fs.readFileSync(body, "utf8")
      assert.match(text, /dt setup <unit> --item <name>/)
      assert.match(text, /--input <KEY>=<value>/)
    })
  }
)
