// cr-dt-011 code review round 1, finding helper-path-prints-the-helper-dir-value: with VOICE_MEMOS_HELPER_DIR
// set, no output of dt status, dt doctor, dt list env-setup-items or dt get, --json included, carries its value.
// The helper's rows name the key and the file, and point at `npx dt-voice-memos harden`, which prints the exact
// path the grant needs. Unset, the rows name the item's declared default in its ~ form. A failed build's message
// names the key too.
//
// A throwaway workspace and a sandboxed home under the system temp folder. The "helper" is an empty synthetic
// file in that sandbox, never built, run or signed; codesign is a stand-in that prints nothing; no `dt setup`
// runs, so nothing is built, and nothing is granted.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { sandbox, cleanupSandboxes, tool } from "./helpers.ts"
import { apply, inspect } from "../lib/voiceMemosSetup.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

const DEFAULT_SHOWN = "~/Library/Application Support/dreamteamer/voice-memos-helper/voice-memos-helper"

describe(
  "cr-dt-011 cr1 helper-path: no output carries VOICE_MEMOS_HELPER_DIR's value",
  { skip: process.platform !== "darwin" && "the connector's rows are macOS only" },
  () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const sb = sandbox()
    const bin = path.join(sb.dir, "bin")
    fs.mkdirSync(bin)
    for (const name of ["sqlite3", "launchctl", "codesign"])
      fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const env = {
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: sb.home,
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    }
    const dir = path.join(sb.dir, "rv-synthetic-helper-dir")
    const helper = path.join(dir, "voice-memos-helper")
    const envFile = path.join(root, ".env")
    const base = fs.readFileSync(envFile, "utf8")
    const compiled = run(root, ["compile"], env)
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)

    /** Every verb the design's revision names, plain and --json, joined. */
    const outputs = () =>
      [
        ["doctor"],
        ["status"],
        ["status", "--json"],
        ["list", "env-setup-items"],
        ["list", "env-setup-items", "--json"],
        ["get", "env-setup-items/connectors-macos/helper-build"],
        ["get", "env-setup-items/connectors-macos/helper-build", "--json"],
        ["get", "env-setup-items/connectors-macos/helper-disk-access", "--json"],
      ]
        .map(args => {
          const r = run(root, args, env)
          return `$ dt ${args.join(" ")}\n${r.stdout}${r.stderr}`
        })
        .join("\n")
    const noValue = (what: string) => {
      const out = outputs()
      assert.ok(!out.includes(dir), `${what}: the value is printed:\n${out}`)
      assert.match(out, /voice-memos-helper in the folder VOICE_MEMOS_HELPER_DIR names/, `${what}:\n${out}`)
      return out
    }

    test("cr-dt-011 cr1 helper-path: not built, there but not executable, and built: the rows name the key", () => {
      fs.writeFileSync(envFile, `${base}VOICE_MEMOS_HELPER_DIR=${dir}\n`)
      assert.match(noValue("not built"), /npx dt-voice-memos harden/)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(helper, "", { mode: 0o644 })
      assert.match(noValue("not executable"), /chmod u\+x/)
      fs.chmodSync(helper, 0o755)
      noValue("built")
    })

    test("cr-dt-011 cr1 helper-path: the access row after a refused grant names the key, not the folder", () => {
      fs.writeFileSync(envFile, `${base}VOICE_MEMOS_HELPER_DIR=${dir}\n`)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(helper, "", { mode: 0o755 })
      const note = path.join(sb.home, ".local", "state", "dreamteamer", "voice-memos-last-run.json")
      fs.mkdirSync(path.dirname(note), { recursive: true })
      const sha = crypto.createHash("sha256").update(fs.readFileSync(helper)).digest("hex")
      fs.writeFileSync(
        note,
        JSON.stringify({ at: "2026-12-05T10:00:00Z", outcome: "grant", helper_sha256: sha, dry_run: true })
      )
      assert.match(noValue("grant"), /Full Disk Access: add the voice-memos-helper in the folder/)
      fs.rmSync(note)
    })

    test("cr-dt-011 cr1 helper-path: unset, the rows name the declared default in its ~ form", () => {
      fs.writeFileSync(envFile, base)
      const out = outputs()
      assert.ok(out.includes(DEFAULT_SHOWN), `the default is not named:\n${out}`)
      assert.ok(!out.includes(path.join(sb.home, "Library")), `the default is printed under the home:\n${out}`)
    })

    test("cr-dt-011 cr1 helper-path: npx dt-voice-memos harden, with that key, prints the path the grant needs", () => {
      // a sandbox of its own: the tool reads the key from its environment, here the sandbox's helper folder
      const other = sandbox("harden-home")
      const r = tool(other, ["harden"])
      assert.equal(r.status, 0, r.stderr)
      assert.ok(r.stdout.includes(other.helper), `harden does not print the helper's path:\n${r.stdout}`)
    })

    test("cr-dt-011 cr1 helper-path: a failed build's message names the key, never the folder", () => {
      const ctx = { root, env: { ...env, VOICE_MEMOS_HELPER_DIR: path.join(sb.dir, "not-built-yet") } }
      const where = path.join(ctx.env.VOICE_MEMOS_HELPER_DIR, "voice-memos-helper")
      const r = apply(ctx, { id: "build-helper", state: "ready" }, {}, () => ({
        status: 1,
        stderr: `could not build the helper with swiftc; nothing was put at ${where}\n`,
      }))
      assert.equal(r.ok, false)
      assert.ok(!r.message.includes(ctx.env.VOICE_MEMOS_HELPER_DIR), r.message)
      assert.match(r.message, /VOICE_MEMOS_HELPER_DIR/)
      // and the unit read straight, with no engine between: the same rows
      const rows = JSON.stringify(inspect(ctx, { run: () => ({ status: 0, stdout: "", stderr: "" }) as any }))
      assert.ok(!rows.includes(ctx.env.VOICE_MEMOS_HELPER_DIR), rows)
    })
  }
)
