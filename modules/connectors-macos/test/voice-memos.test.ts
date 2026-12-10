// CONNECTORS-MACOS: `npx dt-voice-memos` copies new Voice Memos into the recordings inbox. Release 1's file, ported to
// 0.4.0's node command (cr-modules-020 Task 5): the bash tool is gone, so its cases run `run()` of
// bin/dt-voice-memos.ts in this process, on a temporary home with a synthetic store, the helper's logic played by the
// logic variant behind the stand-in launcher (test/fakeMac.ts). The shipped helper is never started.
//
// What changed with the port: the copy reads one folder (Meetings by default) through the copy engine, so a first
// run takes the baseline and `--since` copies what was there before; `--folder` is gone (VOICE_MEMOS_FOLDER chooses);
// off a Mac the command says so and changes nothing. The cases of "where a Mac-only test runs" moved here from the
// retired hardened-helper.test.ts.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { virginWorkspace, installPacked, closure, run as dt, cleanup } from "../../../tests/helpers/workspace.ts"
import {
  NEEDED,
  macOnly,
  macOnlySkip,
  missingTools,
  required,
  cleanupSandboxes,
  landed,
  sandbox,
  type SyntheticMemo,
} from "./helpers.ts"
import { mac, sink, launcherOf, type Mac } from "./fakeMac.ts"
import { run } from "../bin/dt-voice-memos.ts"

after(cleanup)
after(cleanupSandboxes)

const STORE: SyntheticMemo[] = [
  { id: "U1", folder: 1, title: "New Recording 3" },
  { id: "U2", folder: 1, title: "2026 11 17 0930 northwind weekly dana sam" },
  { id: "U3", folder: 1, title: "harbor mutual call", deleted: true },
  { id: "U4", folder: 3, title: "personal note" },
  { id: "U6", folder: 1, title: "still in icloud", file: "none" },
]

async function memos(m: Mac, ...argv: string[]) {
  const out = sink()
  const err = sink()
  const code = await run(argv, {
    env: m.env,
    platform: "darwin",
    home: m.sb.home,
    cwd: m.ws,
    out,
    err,
    launcher: launcherOf(m),
    pinned: m.pinned,
    hardware: () => m.hw,
  })
  return { code, out: out.text(), err: err.text() }
}

describe("npx dt-voice-memos on a synthetic store", { skip: macOnly }, () => {
  let m: Mac
  test("the first run takes the baseline and copies nothing; --dry-run --since lists the folder's settled memos and copies nothing", async () => {
    m = mac(STORE)
    fs.writeFileSync(path.join(m.ws, ".env"), `INBOX_FOLDERS=${m.sb.inbox}\n`)
    const first = await memos(m)
    assert.equal(first.code, 0, first.out + first.err)
    assert.deepEqual(landed(m.sb), [])
    const dry = await memos(m, "--dry-run", "--since", "2000-01-01")
    assert.equal(dry.code, 0, dry.out + dry.err)
    assert.match(dry.out, /2 to copy/)
    assert.deepEqual(landed(m.sb), [])
  })

  test("--since copies the folder's memos, named by their start or their dated title, and leaves out deleted, other-folder and not-yet-here ones", async () => {
    const r = await memos(m, "--since", "2000-01-01")
    assert.equal(r.code, 0, r.out + r.err)
    const files = landed(m.sb)
    assert.equal(files.length, 2, files.join(", "))
    assert.ok(files.includes("2026 11 17 0930 northwind weekly dana sam.m4a"), "a dated title keeps its name")
    assert.ok(
      files.some(f => /^\d{4}-\d{2}-\d{2} \d{4} New Recording 3\.m4a$/.test(f)),
      "an undated title gets the start instant"
    )
    assert.ok(!files.some(f => /harbor|personal|icloud/.test(f)))
  })

  test("a second run copies nothing again", async () => {
    const r = await memos(m, "--since", "2000-01-01")
    assert.equal(r.code, 0, r.out + r.err)
    assert.equal(landed(m.sb).length, 2)
  })

  test("a flag without its value, and an argument it does not know, are usage errors: exit 2, nothing copied", async () => {
    for (const args of [["--since"], ["--folder", "Meetings"], ["--dry-run", "--since"], ["--everything"], ["bogus"]]) {
      const r = await memos(m, ...args)
      assert.equal(r.code, 2, `${args.join(" ")}: exit ${r.code}\n${r.err}`)
      assert.match(r.err, /needs a value|unknown argument|usage/)
    }
    assert.equal(landed(m.sb).length, 2)
  })
})

test("off a Mac it says so and changes nothing", async () => {
  const sb = sandbox()
  const ws = path.join(sb.dir, "ws")
  fs.mkdirSync(ws)
  fs.writeFileSync(path.join(ws, "package.json"), "{}\n")
  fs.writeFileSync(path.join(ws, "package-lock.json"), "{}\n")
  for (const argv of [["--dry-run"], ["setup"], ["harden"], ["recopy"], ["folder", "release"]]) {
    const out = sink()
    const err = sink()
    const code = await run(argv, { env: sb.env, platform: "linux", home: sb.home, cwd: ws, out, err })
    assert.ok(code === 0 || code === 2, `${argv.join(" ")}: exit ${code}`)
    assert.match(out.text() + err.text(), /not a Mac/, argv.join(" "))
  }
  assert.deepEqual(fs.readdirSync(sb.home), [])
})

test("installs with recordings and compiles the importing-voice-memos skill and the /fetch-voice-memos command", () => {
  const root = virginWorkspace()
  installPacked(root, [...closure("connectors-macos")])
  const c = dt(root, ["compile"])
  assert.equal(c.status, 0, `${c.stdout}\n${c.stderr}`)
  assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "skills", "importing-voice-memos", "SKILL.md")))
  assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "commands", "fetch-voice-memos.command.md")))
  // the command is the node entry, with a shebang, executable
  const bin = path.join(root, "node_modules", "@dreamteamer", "connectors-macos", "dist", "bin", "dt-voice-memos.js")
  assert.ok(fs.readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node"), "the command lost its shebang")
  assert.ok(fs.statSync(bin).mode & 0o111, "the command is not executable")
})

describe("where a Mac-only test runs", () => {
  test("it is skipped off a Mac or without the tools, with the reason, unless it is required: then it runs, and fails", () => {
    const off = { platform: "linux", missing: NEEDED }
    const bare = { platform: "darwin", missing: ["swiftc"] }
    const onMac = { platform: "darwin", missing: [] }
    assert.match(String(macOnlySkip({ ...off, required: false })), /macOS with swiftc, codesign and sqlite3 only/)
    assert.match(String(macOnlySkip({ ...bare, required: false })), /macOS with swiftc/)
    assert.equal(macOnlySkip({ ...off, required: true }), false)
    assert.equal(macOnlySkip({ ...bare, required: true }), false)
    assert.equal(macOnlySkip({ ...onMac, required: false }), false)
    assert.equal(macOnlySkip({ ...onMac, required: true }), false)
  })
  test(
    "VOICE_MEMOS_TESTS_REQUIRED=1: this is a Mac with every tool the tests need",
    { skip: !required && "only where VOICE_MEMOS_TESTS_REQUIRED=1 is set" },
    () => {
      assert.equal(process.platform, "darwin", "the Mac-only tests are required here, and this is not a Mac")
      assert.deepEqual(missingTools, [], "the Mac-only tests are required here, and these tools are not on PATH")
      assert.equal(macOnly, false)
    }
  )
})
