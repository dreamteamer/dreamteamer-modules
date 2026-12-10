// CONNECTORS-MACOS: `npx dt-voice-memos harden`, ported to 0.4.0 (cr-modules-020 Task 5; spec 13). Release 1's
// `harden` reported on the helper the Mac had built and `harden --resign` re-signed it after a typed word. 0.4.0's
// helper ships signed with the hardened runtime, and a new signature would change its sha256 (and void its grant), so
// `harden` stays as a report: the placed helper's path, sha256 and flags, and whether it equals the lock; and
// `--resign` answers that it is gone in 0.4.0 and points at `setup`. Neither changes anything.
//
// Measured in this process on temporary homes (test/fakeMac.ts): the shipped helper is copied as a file and only read
// (`codesign -d`); it is never started.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { macOnly, cleanupSandboxes, sha256, buildControlHelper } from "./helpers.ts"
import { mac, sink, placeShipped, type Mac } from "./fakeMac.ts"
import { run } from "../bin/dt-voice-memos.ts"
import { pinnedSha256 } from "../lib/voiceMemos/engine.ts"
import { layout } from "../lib/voiceMemos/paths.ts"

after(cleanupSandboxes)
const PIN = pinnedSha256()

async function harden(m: Mac, ...rest: string[]) {
  const out = sink()
  const err = sink()
  const code = await run(["harden", ...rest], {
    env: m.env,
    platform: "darwin",
    home: m.sb.home,
    cwd: m.ws,
    out,
    err,
    pinned: PIN,
  })
  return { code, out: out.text(), err: err.text() }
}

const snapshot = (dir: string) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .sort()
        .map(n => {
          const p = path.join(dir, n)
          const st = fs.lstatSync(p)
          return `${n}\t${st.isFile() ? sha256(p) : "not a file"}\t${st.mtimeMs}`
        })
    : null

describe("harden reports, and changes nothing", { skip: macOnly }, () => {
  test("no helper: exit 0, says so and that setup places it, and places none", async () => {
    const m = mac()
    fs.rmSync(layout(m.sb.home).helperDir, { recursive: true, force: true })
    const r = await harden(m)
    assert.equal(r.code, 0, r.out + r.err)
    assert.match(r.out, /no helper is placed here: npx dt-voice-memos setup places it/)
    assert.ok(!fs.existsSync(layout(m.sb.home).helperDir))
  })

  test("the package's helper: exit 0, its path, full sha256, flags adhoc,runtime, equal to the lock", async () => {
    const m = mac()
    placeShipped(m.sb.home)
    const before = snapshot(layout(m.sb.home).helperDir)
    const r = await harden(m)
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(r.out.includes(`helper: ${layout(m.sb.home).helper}`))
    assert.ok(r.out.split("\n").includes(`sha256 ${PIN}`))
    assert.match(r.out, /^flags: adhoc,runtime$/m)
    assert.match(r.out, /it equals the helper this package pins/)
    assert.deepEqual(snapshot(layout(m.sb.home).helperDir), before)
  })

  test("another program at the helper's path (a 0.2.0 build): exit 1, its sha256 and flags, not the pinned one, untouched", async () => {
    const m = mac()
    const dir = layout(m.sb.home).helperDir
    fs.rmSync(dir, { recursive: true, force: true })
    const built = buildControlHelper(path.join(m.sb.dir, "control"))
    fs.mkdirSync(dir, { recursive: true })
    fs.copyFileSync(built, layout(m.sb.home).helper)
    const before = snapshot(dir)
    const r = await harden(m)
    assert.equal(r.code, 1, r.out + r.err)
    assert.ok(r.out.split("\n").includes(`sha256 ${sha256(layout(m.sb.home).helper)}`))
    assert.match(r.out, /^flags: adhoc,linker-signed$/m)
    assert.match(r.out, /is not the helper this package pins/)
    assert.deepEqual(snapshot(dir), before)
  })

  test("a link at the helper's path is reported, never followed", async () => {
    const m = mac()
    const dir = layout(m.sb.home).helperDir
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
    const target = path.join(m.sb.dir, "elsewhere")
    fs.writeFileSync(target, "x")
    fs.symlinkSync(target, layout(m.sb.home).helper)
    const r = await harden(m)
    assert.equal(r.code, 1)
    assert.match(r.out, /not a file/)
    assert.doesNotMatch(r.out, /sha256 /)
  })

  test("harden --resign is gone in 0.4.0: exit 2, points at setup, changes nothing; an unknown argument is a usage error", async () => {
    const m = mac()
    placeShipped(m.sb.home)
    const before = snapshot(layout(m.sb.home).helperDir)
    const r = await harden(m, "--resign")
    assert.equal(r.code, 2)
    assert.match(r.err, /harden --resign is gone in 0\.4\.0/)
    assert.match(r.err, /npx dt-voice-memos setup/)
    assert.deepEqual(snapshot(layout(m.sb.home).helperDir), before)
    const u = await harden(m, "--now")
    assert.equal(u.code, 2)
    assert.match(u.err, /unknown argument: --now/)
  })
})
