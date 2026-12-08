// cr-dt-011-p-build-helper-never-rebuilds: with a file at the helper's path, build-helper reads done, is not run,
// and builds nothing; run directly it refuses. A new build voids the helper's Full Disk Access grant, so a helper
// that is there is never built over, signed or moved.
//
// Every home and helper folder is a sandbox under the system temp folder (test/helpers.ts). The build is a stub
// handed to `apply`, and the tool's `build` verb runs only with stand-in `swiftc` and `codesign` first on PATH:
// no real helper is built, signed or started, and no grant, launchd job or Voice Memos store is touched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { sandbox, sandboxed, cleanupSandboxes, sha256, TOOL, type Sandbox } from "./helpers.ts"
import { plan, apply, type Build } from "../lib/voiceMemosSetup.ts"
import { CSRUTIL, type Run } from "../lib/helper.ts"

after(cleanupSandboxes)

/** Stand-ins on PATH: the four tools the rows read, and swiftc and codesign that only pretend. */
function fakeTools(sb: Sandbox) {
  const bin = path.join(sb.dir, "fake-bin")
  fs.mkdirSync(bin, { recursive: true })
  for (const name of ["sqlite3", "launchctl"])
    fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  // swiftc -O -o <out> <src>: writes a stand-in program at <out>; never compiles anything
  fs.writeFileSync(
    path.join(bin, "swiftc"),
    `#!/bin/sh\necho "$@" >> "${path.join(sb.dir, "swiftc.calls")}"\nprintf 'stands for the helper\\n' > "$3"\nchmod 755 "$3"\n`,
    { mode: 0o755 }
  )
  // codesign: signing succeeds, the signature reads hardened, and there are no entitlements
  fs.writeFileSync(
    path.join(bin, "codesign"),
    `#!/bin/sh\ncase "$1" in -dv) echo "CodeDirectory v=20500 size=348 flags=0x10002(adhoc,runtime) hashes=4+2" >&2;; esac\nexit 0\n`,
    { mode: 0o755 }
  )
  return bin
}
/** inspect's two read-only commands, answered from a table. */
const reader: Run = (command, args) =>
  command === CSRUTIL
    ? { status: 0, stdout: "System Integrity Protection status: enabled.\n", stderr: "" }
    : args[0] === "-dv"
      ? { status: 0, stdout: "", stderr: "CodeDirectory v=20500 size=348 flags=0x10002(adhoc,runtime) hashes=4+2\n" }
      : { status: 0, stdout: "", stderr: "" }
const ctxOf = (sb: Sandbox) => ({
  root: sb.dir,
  env: sandboxed({ ...sb.env, PATH: `${fakeTools(sb)}:/usr/bin:/bin` }),
})
const OPTIONS = { platform: "darwin", run: reader }
/** A stub build that records each call and, unless told otherwise, leaves a file at the helper's path. */
function stub(sb: Sandbox, leaves = true) {
  const calls: unknown[] = []
  const build: Build = ctx => {
    calls.push(ctx)
    if (leaves) {
      fs.mkdirSync(sb.helperDir, { recursive: true })
      fs.writeFileSync(sb.helper, "built by the stub", { mode: 0o755 })
    }
    return { status: 0, stderr: "" }
  }
  return { build, calls }
}
const snapshot = (file: string) => {
  const st = fs.lstatSync(file)
  return {
    sha: st.isSymbolicLink() ? fs.readlinkSync(file) : sha256(file),
    ino: st.ino,
    mtime: st.mtimeMs,
    mode: st.mode,
  }
}
const buildAction = (p: ReturnType<typeof plan>) => p.actions.find(a => a.id === "build-helper")

describe("cr-dt-011 p-build-helper-never-rebuilds: through the unit", () => {
  for (const kind of ["a helper", "a file that is no program", "a link that leads nowhere"]) {
    test(`with ${kind} at the helper's path: build-helper reads done, apply builds nothing, and a forged ready is refused`, () => {
      const sb = sandbox()
      fs.mkdirSync(sb.helperDir, { recursive: true })
      if (kind === "a link that leads nowhere") fs.symlinkSync(path.join(sb.dir, "gone"), sb.helper)
      else fs.writeFileSync(sb.helper, kind, { mode: kind === "a helper" ? 0o755 : 0o644 })
      const was = snapshot(sb.helper)
      const ctx = ctxOf(sb)
      const action = buildAction(plan(ctx, {}, OPTIONS))
      assert.equal(action?.state, "done")
      assert.match((action as { reason?: string } | undefined)?.reason ?? "", /never rebuilt/)
      const { build, calls } = stub(sb)
      const done = apply(ctx, action, {}, build)
      assert.equal(done.ok, true)
      assert.match(done.message, /nothing to do/)
      const forged = apply(ctx, { ...action, state: "ready" }, {}, build)
      assert.equal(forged.ok, false, "a plan read before the file landed does not get to build over it")
      assert.match(forged.message, /never rebuilt/)
      assert.equal(calls.length, 0, "no build was invoked")
      assert.deepEqual(snapshot(sb.helper), was, "the file at the helper's path is untouched")
      assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
    })
  }

  test("with nothing there: build-helper is ready, runs the build once, and then reads done", () => {
    const sb = sandbox()
    const ctx = ctxOf(sb)
    const action = buildAction(plan(ctx, {}, OPTIONS))
    assert.equal(action?.state, "ready")
    const { build, calls } = stub(sb)
    const r = apply(ctx, action, {}, build)
    assert.equal(r.ok, true, r.message)
    assert.equal(calls.length, 1)
    assert.equal(buildAction(plan(ctx, {}, OPTIONS))?.state, "done")
    assert.doesNotMatch(r.message, new RegExp(sb.helperDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "no path printed")
  })

  test("a build that exits 0 and leaves nothing is a failure, not a done", () => {
    const sb = sandbox()
    const ctx = ctxOf(sb)
    const { build } = stub(sb, false)
    const r = apply(ctx, buildAction(plan(ctx, {}, OPTIONS)), {}, build)
    assert.equal(r.ok, false)
    assert.match(r.message, /left no helper/)
  })
})

describe(
  "cr-dt-011 p-build-helper-never-rebuilds: run directly, `dt-voice-memos build`",
  { skip: process.platform !== "darwin" && "the tool runs on macOS only" },
  () => {
    const build = (sb: Sandbox) =>
      spawnSync(TOOL, ["build"], {
        env: sandboxed({ ...sb.env, PATH: `${fakeTools(sb)}:/usr/bin:/bin` }),
        cwd: sb.dir,
        encoding: "utf8",
        timeout: 60_000,
      })

    test("with a file at the helper's path it refuses, exit 1, and builds nothing", () => {
      const sb = sandbox()
      fs.mkdirSync(sb.helperDir, { recursive: true })
      fs.writeFileSync(sb.helper, "a helper that may hold a grant", { mode: 0o755 })
      const was = snapshot(sb.helper)
      const r = build(sb)
      assert.equal(r.status, 1, r.stderr)
      assert.match(r.stderr, /never rebuilt/)
      assert.ok(!fs.existsSync(path.join(sb.dir, "swiftc.calls")), "swiftc was not run")
      assert.deepEqual(snapshot(sb.helper), was)
      assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"])
    })

    test("with nothing there it builds once with the stand-in toolchain, then refuses a second time", () => {
      const sb = sandbox()
      const r = build(sb)
      assert.equal(r.status, 0, r.stderr)
      assert.ok(fs.existsSync(sb.helper))
      assert.deepEqual(fs.readdirSync(sb.helperDir), ["voice-memos-helper"], "no build folder left behind")
      const was = snapshot(sb.helper)
      const again = build(sb)
      assert.equal(again.status, 1)
      assert.deepEqual(snapshot(sb.helper), was)
      assert.equal(fs.readFileSync(path.join(sb.dir, "swiftc.calls"), "utf8").trim().split("\n").length, 1)
    })

    test("build takes no argument", () => {
      const sb = sandbox()
      const r = spawnSync(TOOL, ["build", "--force"], {
        env: sandboxed({ ...sb.env, PATH: `${fakeTools(sb)}:/usr/bin:/bin` }),
        encoding: "utf8",
      })
      assert.equal(r.status, 2)
      assert.ok(!fs.existsSync(sb.helperDir))
    })
  }
)
