// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h4-voice-memos-empty-or-bad-path).
//
// One VOICE_MEMOS path key set to an empty value (VOICE_MEMOS_INBOX=) and another to a synthetic path that does not
// exist (VOICE_MEMOS_STATE): neither item reads ready in dt doctor, dt list or dt get; each detail names its own
// [rescoped 2026-12-08 under cr-dt-012 D4, "empty is unset": the empty inbox reads as unset and may read ready only on
// its stated INBOX_FOLDERS fallback, never as a set path; HQ Gilad decision logged the same day]
// key and prints no other key's value; dt setup macos-voice-memos --item VOICE_MEMOS_INBOX --input
// VOICE_MEMOS_INBOX=<synthetic> writes only that key, and the other line of .env is byte-identical.
// Written by the test stage from the record's steps and expected; the builder never read it.
//
// A throwaway workspace and a sandboxed home under the system temp folder; PATH holds no swiftc, and --item names
// only the key's item. No --allow, no --authorize, no grant.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sandbox, cleanupSandboxes } from "../../modules/connectors-macos/test/helpers.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

const INBOX = "env/VOICE_MEMOS_INBOX"
const STATE = "env/VOICE_MEMOS_STATE"

test(
  "cr-dt-011 hm4-voice-memos-empty-or-bad-path: an empty or non-existent VOICE_MEMOS path never reads ready, and --item writes only its key",
  { skip: process.platform !== "darwin" && "the connector's items are macOS only" },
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
    const compiled = run(root, ["compile"], env)
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)

    const nowhere = path.join(sb.dir, "hm4-no-such-folder", "copied.tsv")
    const envFile = path.join(root, ".env")
    const stateLine = `VOICE_MEMOS_STATE=${nowhere}`
    fs.writeFileSync(envFile, fs.readFileSync(envFile, "utf8") + `VOICE_MEMOS_INBOX=\n${stateLine}\n`)

    const problems: string[] = []
    const doctor = run(root, ["doctor"], env)
    const listed = run(root, ["list", "env", "--json"], env)
    assert.equal(listed.status, 0, listed.stderr)
    const byId = new Map(JSON.parse(listed.stdout).map((i: any) => [`env/${String(i.id).replace(/^env\//, "")}`, i]))
    for (const [ref, key, otherValue] of [
      [INBOX, "VOICE_MEMOS_INBOX", nowhere],
      [STATE, "VOICE_MEMOS_STATE", null],
    ] as const) {
      const g = run(root, ["get", ref, "--json"], env)
      assert.equal(g.status, 0, g.stderr)
      const got = JSON.parse(g.stdout)
      const l = byId.get(ref) as any
      for (const [verb, it] of [
        ["dt get", got],
        ["dt list", l],
      ] as const) {
        // cr-dt-012 D4 (one release with this request): an empty value is absent in its layer, so VOICE_MEMOS_INBOX=
        // reads as unset, and an unset inbox is the item's documented fallback to the first INBOX_FOLDERS root.
        // That is ready only while the detail says so; the empty value is never read as a set path.
        const unsetFallback = ref === INBOX && /VOICE_MEMOS_INBOX unset; falls back/.test(String(it?.detail ?? ""))
        if (it?.state === "ready" && !unsetFallback) problems.push(`${ref}: ${verb} reads ready (${it.detail})`)
        if (!String(it?.detail ?? "").includes(key))
          problems.push(`${ref}: ${verb}'s detail does not name ${key}: ${it?.detail}`)
        if (otherValue && String(it?.detail ?? "").includes(otherValue))
          problems.push(`${ref}: ${verb}'s detail prints another key's value`)
      }
      const row = doctor.stdout.split("\n").find(r => r.includes(key)) ?? ""
      if (/^ {2}✔/.test(row) && !(ref === INBOX && /VOICE_MEMOS_INBOX unset; falls back/.test(row)))
        problems.push(`${ref}: dt doctor reads ready: ${row}`)
    }
    if (doctor.stdout.includes(nowhere)) problems.push("dt doctor prints VOICE_MEMOS_STATE's value")

    const r = run(
      root,
      [
        "setup",
        "macos-voice-memos",
        "--item",
        "VOICE_MEMOS_INBOX",
        "--input",
        `VOICE_MEMOS_INBOX=${sb.inbox}`,
        "--no-input",
      ],
      env
    )
    assert.notEqual(r.status, null, r.stderr)
    const after = fs.readFileSync(envFile, "utf8")
    if (!after.split("\n").some(l => l.replace(/"/g, "") === `VOICE_MEMOS_INBOX=${sb.inbox}`))
      problems.push(`the setup did not write VOICE_MEMOS_INBOX:\n${r.stdout}${r.stderr}\n${after}`)
    if (!after.split("\n").includes(stateLine)) problems.push(`the other line of .env changed:\n${after}`)
    if (/✔ build-helper/.test(r.stdout)) problems.push("build-helper ran")

    assert.deepEqual(problems, [], `doctor:\n${doctor.stdout}`)
  }
)
