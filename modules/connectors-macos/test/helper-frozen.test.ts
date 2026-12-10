// CONNECTORS-MACOS 0.4.0: the frozen helper (spec sections 7 and 8; acceptance lines 9 and 11).
//
// The shipped binary is checked as a file: its pin, its two architectures, its signature, the strings in it and
// a rebuild of its source. Its logic runs as the logic variant (main.swift compiled with -D DT_HELPER_TEST and
// signed by build.sh as the shipped one is) against a synthetic store under a temporary home, which the variant
// is pointed at with --test-home. The shipped binary is started only with arguments that carry no --job, so it
// never opens a file under the real home; the real helper, the real store and the real helper folder are never
// touched (test/helpers.ts).
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import {
  FROZEN,
  FOLDERS,
  MEMOS,
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  startHelper,
  buildLogicVariant,
  copyHelper,
  syntheticStore,
  storeOf,
  cOf,
  hashTree,
  census,
  injectLibrary,
  launchOnce,
  launchdReachable,
  loadedJobs,
  TEST_JOB_PREFIX,
  sha256,
  flags,
  entitlements,
  MAX_BLOB,
  type Sandbox,
} from "./helpers.ts"
import { packedFiles } from "../../../tests/helpers/workspace.ts"
import { spawnRun, systemProtection } from "../lib/helper.ts"

after(cleanupSandboxes)

const readJSON = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"))
const lock = () => readJSON(FROZEN.lock) as Record<string, unknown>
/** The first line of `<cmd> 2>&1`, as build.sh writes the lock's toolchain (swiftc prints its driver line on stderr, first). */
const firstLine = (cmd: string, args: string[]) => {
  const r = spawnSync("bash", ["-c", '"$0" "$@" 2>&1 | head -1', cmd, ...args], { encoding: "utf8" })
  return r.stdout.trim()
}

/** The shipped binary, started from a copy in the temporary folder, only with arguments that name no job. */
function shipped(args: string[], env: Record<string, string> = {}) {
  assert.ok(!args.includes("--job"), "the shipped binary is never given a job: it would write under the real home")
  return startHelper(copyHelper(FROZEN.binary), args, env)
}

describe("line 11: the shipped binary, as a file", { skip: macOnly }, () => {
  test("line 11: its sha256 equals the lock's and the history's last line, and the lock pins main.swift", () => {
    const pinned = lock()
    assert.ok(
      fs.existsSync(FROZEN.binary),
      "no assembled helper: it is a build output now (npm run build, or node helper/assemble.ts)"
    )
    assert.equal(pinned.helper_version, 1)
    assert.equal(sha256(FROZEN.binary), pinned.sha256, "the committed binary is not the pinned one")
    assert.equal(sha256(FROZEN.source), pinned.source_sha256, "main.swift changed since the binary was built")
    const history = readJSON(FROZEN.history) as { helper_version: number; sha256: string }[]
    assert.ok(Array.isArray(history) && history.length >= 1)
    assert.deepEqual(history.at(-1), { helper_version: 1, sha256: pinned.sha256 })
    const lines = fs.readFileSync(FROZEN.history, "utf8").trim().split("\n")
    assert.match(lines.at(-2) ?? "", new RegExp(String(pinned.sha256)), "the lock's sha256 is not history's last line")
    assert.match(String(pinned.toolchain), /^swift-driver version: .*Apple Swift version /)
    assert.match(String(pinned.sdk), /^\d+\.\d+/)
  })

  test("line 11: the two thin slices are committed under 210 KB each, signed ad hoc with the hardened runtime on their own, and pinned", () => {
    const pinned = lock().slices as Record<string, string>
    assert.deepEqual(Object.keys(pinned ?? {}).sort(), ["arm64", "x86_64"], "the lock does not pin the two slices")
    const tracked = spawnSync("git", ["ls-files", "--", "slices", "dt-voice-memos-helper"], {
      cwd: FROZEN.dir,
      encoding: "utf8",
    })
      .stdout.split("\n")
      .filter(Boolean)
      .sort()
    assert.deepEqual(tracked, ["slices/dt-voice-memos-helper.arm64", "slices/dt-voice-memos-helper.x86_64"])
    for (const [arch, file] of Object.entries(FROZEN.slices)) {
      assert.ok(fs.statSync(file).size < MAX_BLOB, `the ${arch} slice is over the leak gate's 210 KB`)
      assert.equal(sha256(file), pinned[arch], `the ${arch} slice is not the pinned one`)
      const r = spawnSync("lipo", ["-archs", file], { encoding: "utf8" })
      assert.equal(r.stdout.trim(), arch, `the ${arch} slice is not thin`)
      assert.equal(flags(file), "adhoc,runtime", `the ${arch} slice is not signed with the hardened runtime`)
      assert.equal(entitlements(file), "", `the ${arch} slice carries entitlements`)
      assert.match(
        spawnSync("codesign", ["-dv", file], { encoding: "utf8" }).stderr,
        /^Identifier=dev\.dreamteamer\.voice-memos-helper$/m
      )
      assert.equal(spawnSync("codesign", ["-v", file]).status, 0, `the ${arch} slice's signature does not verify`)
    }
    // the universal file is a build output: ignored, so no blob over 210 KB can be committed by a slip
    assert.equal(
      spawnSync("git", ["check-ignore", "-q", FROZEN.binary]).status,
      0,
      "the assembled helper is not ignored"
    )
  })

  test("line 11: the node assembly equals lipo -create of the two slices, byte for byte", () => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "dt-voice-memos-assemble-"))
    try {
      const byNode = path.join(dir, "node")
      const byLipo = path.join(dir, "lipo")
      const slices = [FROZEN.slices.arm64, FROZEN.slices.x86_64]
      const n = spawnSync(process.execPath, [FROZEN.assemble, "--out", byNode, ...slices], { encoding: "utf8" })
      assert.equal(n.status, 0, n.stderr)
      const l = spawnSync("lipo", ["-create", ...slices, "-output", byLipo], { encoding: "utf8" })
      assert.equal(l.status, 0, l.stderr)
      assert.equal(sha256(byNode), sha256(byLipo), "the node writer and lipo disagree")
      // the order the slices are named in does not change the file
      const again = path.join(dir, "again")
      spawnSync(process.execPath, [FROZEN.assemble, "--out", again, ...slices.reverse()])
      assert.equal(sha256(again), sha256(byLipo))
      assert.equal(fs.statSync(byNode).mode & 0o777, 0o755)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("line 11: the package build assembles the helper with no lipo and no swift, and refuses a slice off its pin", () => {
    // a copy of the module under a root of its own, built as prepack builds it, with only node on PATH (the
    // Ubuntu release runner has no lipo and no swiftc)
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "dt-voice-memos-package-build-"))
    try {
      const mod = path.join(root, "modules", "connectors-macos")
      fs.cpSync(path.join(FROZEN.dir, ".."), mod, {
        recursive: true,
        filter: src => !/node_modules|[/]dist$/.test(src) && src !== FROZEN.binary,
      })
      assert.ok(!fs.existsSync(path.join(mod, "helper", "dt-voice-memos-helper")))
      const repo = path.join(FROZEN.dir, "..", "..", "..")
      const build = path.join(repo, "scripts", "build.ts")
      // tsc finds @types/node from the root it builds, as in the checkout
      fs.symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"), "dir")
      const env = { PATH: path.dirname(process.execPath), HOME: root }
      assert.equal(spawnSync("lipo", ["-h"], { env }).error?.message.includes("ENOENT"), true)
      const r = spawnSync(process.execPath, [build, `--root=${root}`, "--module=connectors-macos"], {
        env,
        encoding: "utf8",
        timeout: 300_000,
      })
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
      const assembled = path.join(mod, "helper", "dt-voice-memos-helper")
      assert.equal(sha256(assembled), lock().sha256, "the package build did not assemble the pinned helper")
      assert.equal(fs.statSync(assembled).mode & 0o777, 0o755)
      // a slice that is not the pinned one stops the build, and leaves no helper behind
      fs.rmSync(assembled)
      fs.appendFileSync(path.join(mod, "helper", "slices", "dt-voice-memos-helper.x86_64"), "x")
      const bad = spawnSync(process.execPath, [build, `--root=${root}`, "--module=connectors-macos"], {
        env,
        encoding: "utf8",
        timeout: 300_000,
      })
      assert.notEqual(bad.status, 0, "a slice off its pin was assembled")
      assert.match(`${bad.stdout}${bad.stderr}`, /x86_64.*pin/)
      assert.ok(!fs.existsSync(assembled), "a helper was left behind by a refused assembly")
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test("line 11: npm pack ships the assembled helper, its source, lock and history, not the slices or the TypeScript assembler", () => {
    const files = packedFiles("connectors-macos")
    for (const f of [
      "helper/dt-voice-memos-helper",
      "helper/main.swift",
      "helper/build.sh",
      "helper/helper.lock.json",
      "helper/history.json",
    ])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
    assert.deepEqual(
      files.filter(f => f.startsWith("helper/slices")),
      [],
      "the tarball ships the slices beside the assembled helper"
    )
    // npm ships a build, never TypeScript (tests/manifests.test.ts): the assembler runs from the source tree, at
    // prepack and in CI, and a rebuild to compare is done in a clone at the release tag (the README says so)
    assert.ok(!files.includes("helper/assemble.ts"), "the tarball ships the TypeScript assembler")
  })

  test("line 11: lipo -archs is x86_64 arm64, and the mode is executable", () => {
    const r = spawnSync("lipo", ["-archs", FROZEN.binary], { encoding: "utf8" })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout.trim(), "x86_64 arm64")
    assert.equal(fs.statSync(FROZEN.binary).mode & 0o111, 0o111, "the committed binary is not executable")
  })

  test("line 11: signed ad hoc with the hardened runtime, its identifier, and no entitlements", () => {
    assert.equal(flags(FROZEN.binary), "adhoc,runtime")
    assert.equal(entitlements(FROZEN.binary), "", "the shipped helper carries entitlements")
    const r = spawnSync("codesign", ["-dv", FROZEN.binary], { encoding: "utf8" })
    assert.match(r.stderr, /^Identifier=dev\.dreamteamer\.voice-memos-helper$/m)
    assert.equal(spawnSync("codesign", ["-v", FROZEN.binary]).status, 0, "the signature does not verify")
  })

  test("line 11: strings holds no /Users/, /home/, test-home or whoami", () => {
    const r = spawnSync("strings", ["-a", FROZEN.binary], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    assert.equal(r.status, 0, r.stderr)
    for (const needle of ["/Users/", "/home/", "test-home", "whoami", "DT_HELPER_TEST", "main.swift"])
      assert.ok(!r.stdout.includes(needle), `the shipped binary holds ${JSON.stringify(needle)}`)
  })

  test("line 11: started, it answers version and refuses --test-home and whoami as bad arguments", t => {
    const v = shipped(["version"], { HOME: "/nonexistent" })
    assert.equal(v.status, 0, v.stderr)
    const said = JSON.parse(v.stdout)
    assert.equal(said.helper, 1)
    assert.equal(said.arch, process.arch === "arm64" ? "arm64" : "x86_64")
    assert.equal(said.translated, false)
    assert.match(said.macos, /^\d+\.\d+(\.\d+)? \(\w+\)$/)
    for (const args of [["version", "--test-home", os.tmpdir()], ["whoami"], ["version", "extra"]]) {
      const r = shipped(args)
      assert.equal(r.status, 2, `${args.join(" ")}: exit ${r.status}`)
      assert.equal(JSON.parse(r.stdout).outcome, "bad-argument")
    }
    // the other half of the universal binary, under Rosetta where this Mac has it
    if (process.arch === "arm64" && spawnSync("arch", ["-x86_64", "/usr/bin/true"]).status === 0) {
      const x = spawnSync("arch", ["-x86_64", copyHelper(FROZEN.binary), "version"], { encoding: "utf8" })
      assert.equal(x.status, 0, x.stderr)
      assert.deepEqual([JSON.parse(x.stdout).arch, JSON.parse(x.stdout).translated], ["x86_64", true])
    } else t.diagnostic("the x86_64 half was not started: no Rosetta on this Mac")
  })

  test("line 11: build.sh rebuilds it byte for byte where the toolchain is the lock's", t => {
    const pinned = String(lock().toolchain)
    const here = firstLine("swiftc", ["--version"])
    if (here !== pinned) {
      // never green by a silent skip: the run says which two toolchains it could not compare
      const said = `rebuild not compared: runner ${here}, pinned ${pinned}`
      t.diagnostic(said)
      process.stdout.write(`::warning title=connectors-macos::${said}\n`)
      return
    }
    const out = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "dt-voice-memos-rebuild-")), "rebuilt")
    const cwd = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "dt-voice-memos-elsewhere-"))
    const r = spawnSync("bash", [FROZEN.build, out], { cwd, encoding: "utf8", timeout: 600_000 })
    assert.equal(r.status, 0, r.stderr)
    // each slice, and the universal file joined from them (build.sh writes the slices beside it)
    for (const [arch, file] of Object.entries(FROZEN.slices))
      assert.equal(sha256(`${out}.${arch}`), sha256(file), `build.sh does not reproduce the committed ${arch} slice`)
    assert.equal(sha256(out), sha256(FROZEN.binary), "build.sh does not reproduce the pinned helper")
    fs.rmSync(path.dirname(out), { recursive: true, force: true })
    fs.rmSync(cwd, { recursive: true, force: true })
  })

  test("line 11: the package ships the helper folder", () => {
    const pkg = readJSON(path.join(FROZEN.dir, "..", "package.json"))
    assert.ok(pkg.files.includes("helper"), `files: ${pkg.files.join(", ")}`)
  })

  // line 20: what a push can change is the committed slices; the macOS job's `npm run build` (no continue-on-error,
  // tests/workflow-contexts.test.ts) assembles them and must fail, leaving no helper, when one is off its pin, was
  // signed again without the hardened runtime, or is missing: the job is then red, and so is the `ci` context.
  test("line 20: the job's build fails and leaves no helper for a slice off its pin, signed without the hardened runtime, or missing", () => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "dt-voice-memos-pushed-"))
    try {
      const repo = path.join(FROZEN.dir, "..", "..", "..")
      fs.symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"), "dir")
      const mod = path.join(root, "modules", "connectors-macos")
      const slice = (arch: string) => path.join(mod, "helper", "slices", `dt-voice-memos-helper.${arch}`)
      const fresh = () => {
        fs.rmSync(mod, { recursive: true, force: true })
        fs.cpSync(path.join(FROZEN.dir, ".."), mod, {
          recursive: true,
          filter: src => !/node_modules|[/]dist$/.test(src) && src !== FROZEN.binary,
        })
      }
      const build = () =>
        spawnSync(
          process.execPath,
          [path.join(repo, "scripts", "build.ts"), `--root=${root}`, "--module=connectors-macos"],
          {
            env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
            encoding: "utf8",
            timeout: 300_000,
          }
        )
      const assembled = path.join(mod, "helper", "dt-voice-memos-helper")

      fresh()
      const good = build()
      assert.equal(good.status, 0, `the unchanged slices do not build: ${good.stderr}`)
      assert.equal(sha256(assembled), lock().sha256)

      const pushes: Record<string, () => void> = {
        "a slice with one byte changed": () => fs.appendFileSync(slice("arm64"), "x"),
        "a slice signed again without the hardened runtime": () => {
          const r = spawnSync("codesign", ["-s", "-", "-f", slice("x86_64")], { encoding: "utf8" })
          assert.equal(r.status, 0, r.stderr)
          assert.doesNotMatch(flags(slice("x86_64")) ?? "", /runtime/)
        },
        "an architecture missing": () => fs.rmSync(slice("x86_64")),
      }
      for (const [push, make] of Object.entries(pushes)) {
        fresh()
        make()
        const r = build()
        assert.notEqual(r.status, 0, `${push}: the build passed`)
        assert.ok(!fs.existsSync(assembled), `${push}: a helper was left behind`)
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

test("line 11: main.swift takes no path from the environment, and holds #if DT_HELPER_TEST exactly once", () => {
  const source = fs.readFileSync(FROZEN.source, "utf8")
  for (const banned of [
    "NSHomeDirectory",
    "homeDirectoryForCurrentUser",
    "NSSearchPathForDirectoriesInDomains",
    "FileManager.default.urls(for:",
    "expandingTildeInPath",
    "getenv",
    "ProcessInfo",
    "environment",
    "UserDefaults",
    // CFPreferences: the one read of the screenshot location setting, held to exactly once and to its domain and key
    // by helper-screenshots.test.ts; it chooses no path (the Desktop is compiled in), it can only refuse
    "CFFIXED_USER_HOME",
    '"HOME"',
    "Process(",
    "posix_spawn",
    "URLSession",
    "socket(",
  ])
    assert.ok(!source.includes(banned), `main.swift uses ${banned}`)
  assert.equal(source.match(/#if DT_HELPER_TEST\b/g)?.length, 1)
  assert.match(source, /getpwuid_r\(getuid\(\)/)
  // amendment A: no folder is compiled in; the folder is the caller's --folder, or --all-folders
  assert.ok(!source.includes('"Meetings"'), "a folder name is compiled into the helper")
  assert.match(source, /"--all-folders"/)
})

// ── the logic variant, on a synthetic store ───────────────────────────────────────────────────────────

let jobs = 0
const nextJob = () => `j-${process.pid}-${++jobs}`

interface Run {
  status: number | null
  stdout: string
  result: Record<string, any> | null
  job: string
}
function variantRun(sb: Sandbox, verb: string, args: string[] = [], env: Record<string, string> = {}): Run {
  const job = nextJob()
  const withJob = verb === "version" || verb === "whoami" ? args : ["--job", job, ...args]
  const r = startHelper(
    buildLogicVariant(),
    [verb, ...withJob, "--test-home", sb.home],
    sandboxed({ ...sb.env, ...env })
  )
  const file = path.join(cOf(sb.home), "run", `${job}.json`)
  return { status: r.status, stdout: r.stdout, result: fs.existsSync(file) ? readJSON(file) : null, job }
}
const ids = (result: Record<string, any> | null) => (result?.memos ?? []).map((m: { id: string }) => m.id).sort()

describe("line 11: the logic variant on a synthetic store", { skip: macOnly }, () => {
  let sb: Sandbox
  before(() => {
    sb = sandbox()
    syntheticStore(sb.home)
  })

  test("line 11: whoami takes the home from the user database, not HOME or CFFIXED_USER_HOME", () => {
    const fake = path.join(sb.dir, "fake-home")
    fs.mkdirSync(fake, { recursive: true })
    const r = startHelper(
      buildLogicVariant(),
      ["whoami"],
      sandboxed({ ...sb.env, HOME: fake, CFFIXED_USER_HOME: fake })
    )
    assert.equal(r.status, 0, r.stderr)
    const said = JSON.parse(r.stdout)
    assert.equal(said.home, os.userInfo().homedir)
    assert.equal(
      said.c,
      path.join(os.userInfo().homedir, "Library", "Application Support", "dreamteamer-connectors-macos")
    )
    assert.notEqual(said.home, fake)
  })

  test("line 11: every file of the store has the same sha256 after each verb, and C holds only that verb's outputs", () => {
    const store = storeOf(sb.home)
    const c = cOf(sb.home)
    const before = hashTree(store)
    assert.ok(Object.keys(before).length > 5)
    const outsideC = () =>
      census(sb.home).filter(
        p => !p.startsWith(path.join(path.relative(sb.home, c)) + path.sep) && p !== path.relative(sb.home, c) + "/"
      )
    const restBefore = outsideC()
    const base = ["run/", "tmp/", "export/"]
    const cases: [string, string[], (job: string) => string[]][] = [
      ["version", [], () => []],
      ["probe", ["--folder", "Meetings"], job => [`run/${job}.json`]],
      ["list", ["--folder", "Meetings"], job => [`run/${job}.json`]],
      [
        "export",
        ["--folder", "Meetings", "--id", "M-ONE", "--id", "M-QTA", "--id", "P-ONE"],
        job => [`run/${job}.json`, `export/${job}/`, `export/${job}/M-ONE.m4a`, `export/${job}/M-QTA.qta`],
      ],
      ["list", ["--folder", "Personal"], job => [`run/${job}.json`]],
      ["probe", ["--folder", "Meetings", "--bogus", "x"], job => [`run/${job}.json`]],
    ]
    const expected = new Set<string>()
    for (const [verb, args, outputs] of cases) {
      for (const f of fs.existsSync(c) ? census(c) : []) expected.add(f)
      const r = variantRun(sb, verb, args)
      assert.ok(r.status === 0 || r.status === 2, `${verb}: exit ${r.status}\n${r.stdout}`)
      assert.deepEqual(hashTree(store), before, `${verb} ${args.join(" ")} changed a file of the store`)
      if (verb === "version") continue
      for (const f of [...base, ...outputs(r.job)]) expected.add(f)
      assert.deepEqual(
        census(c).filter(f => !expected.has(f)),
        [],
        `${verb} ${args.join(" ")} left something else in C`
      )
      assert.deepEqual(fs.readdirSync(path.join(c, "tmp")), [], `${verb}: the database copy is still in tmp/`)
      assert.deepEqual(outsideC(), restBefore, `${verb} wrote outside C`)
    }
    // the folder modes: every folder the helper made is the user's alone
    for (const d of ["", "run", "tmp", "export"])
      assert.equal(fs.statSync(path.join(c, d)).mode & 0o777, 0o700, `C/${d}`)
  })

  test("line 11: a link planted under C answers staging-not-a-folder and nothing is written through it", () => {
    const c = cOf(sb.home)
    const elsewhere = path.join(sb.dir, "elsewhere")
    fs.mkdirSync(elsewhere, { recursive: true })
    // a link where the export folder goes: answered in run/, nothing written through the link
    fs.rmSync(path.join(c, "export"), { recursive: true, force: true })
    fs.symlinkSync(elsewhere, path.join(c, "export"))
    let r = variantRun(sb, "export", ["--folder", "Meetings", "--id", "M-ONE"])
    assert.equal(r.status, 3, r.stdout)
    assert.equal(JSON.parse(r.stdout).outcome, "staging-not-a-folder")
    assert.deepEqual(fs.readdirSync(elsewhere), [])
    fs.unlinkSync(path.join(c, "export"))
    // a link inside tmp/: answered in run/ as staging-not-a-folder, and the list is not read
    fs.symlinkSync(elsewhere, path.join(c, "tmp", "planted"))
    r = variantRun(sb, "list", ["--folder", "Meetings"])
    assert.equal(r.status, 0, r.stdout)
    assert.equal(r.result?.outcome, "staging-not-a-folder")
    assert.equal(r.result?.where, "tmp/planted")
    assert.equal(r.result?.memos, undefined)
    assert.deepEqual(fs.readdirSync(elsewhere), [])
    fs.unlinkSync(path.join(c, "tmp", "planted"))
    // a link at run/ itself: nowhere to answer, so it says so on stdout and writes nothing
    fs.rmSync(path.join(c, "run"), { recursive: true, force: true })
    fs.symlinkSync(elsewhere, path.join(c, "run"))
    r = variantRun(sb, "probe", ["--folder", "Meetings"])
    assert.equal(r.status, 3, r.stdout)
    assert.deepEqual([JSON.parse(r.stdout).outcome, JSON.parse(r.stdout).where], ["staging-not-a-folder", "run"])
    assert.deepEqual(fs.readdirSync(elsewhere), [])
    fs.unlinkSync(path.join(c, "run"))
  })

  test("line 11: a ZPATH that resolves outside the store answers outside-store, and nothing is copied", () => {
    const sb2 = sandbox()
    const outside = path.join(sb2.dir, "outside.m4a")
    syntheticStore(sb2.home, [
      { id: "M-ESCAPE", folder: 1, title: "escape", zpath: "../../../../../outside.m4a" },
      { id: "M-ABSOLUTE", folder: 1, title: "absolute", zpath: outside },
      { id: "M-LINKED", folder: 1, title: "linked", zpath: "linked.m4a" },
    ])
    fs.copyFileSync(path.join(storeOf(sb.home), "M-ONE.m4a"), outside)
    const old = new Date(Date.now() - 600_000)
    fs.utimesSync(outside, old, old)
    fs.symlinkSync(outside, path.join(storeOf(sb2.home), "linked.m4a"))
    const listed = variantRun(sb2, "list", ["--folder", "Meetings"])
    const states = Object.fromEntries(listed.result?.memos.map((m: any) => [m.id, m.file_state]))
    assert.deepEqual(states, {
      "M-ABSOLUTE": "outside-store",
      "M-ESCAPE": "outside-store",
      "M-LINKED": "outside-store",
    })
    const r = variantRun(sb2, "export", [
      "--folder",
      "Meetings",
      "--id",
      "M-ESCAPE",
      "--id",
      "M-ABSOLUTE",
      "--id",
      "M-LINKED",
    ])
    assert.deepEqual(r.result?.results, [
      { id: "M-ESCAPE", state: "outside-store" },
      { id: "M-ABSOLUTE", state: "outside-store" },
      { id: "M-LINKED", state: "outside-store" },
    ])
    assert.ok(!fs.existsSync(path.join(cOf(sb2.home), "export", r.job)), "an export folder was made for nothing")
  })

  test("line 11: an unknown schema answers schema-unsupported with the columns found, and nothing is copied", () => {
    const sb2 = sandbox()
    const store = storeOf(sb2.home)
    fs.mkdirSync(store, { recursive: true })
    fs.mkdirSync(path.join(sb2.home, "Library", "Application Support"), { recursive: true })
    const sql =
      "CREATE TABLE ZFOLDER(Z_PK INTEGER PRIMARY KEY, ZENCRYPTEDNAME TEXT);INSERT INTO ZFOLDER VALUES(1,'Meetings');" +
      "CREATE TABLE ZCLOUDRECORDING(ZUNIQUEID TEXT, ZDATE REAL, ZTITLE TEXT, ZPATH TEXT, ZFOLDER INT, ZEVICTIONDATE REAL)"
    assert.equal(spawnSync("sqlite3", [path.join(store, "CloudRecordings.db"), sql]).status, 0)
    const r = variantRun(sb2, "export", ["--folder", "Meetings", "--id", "M-ONE"])
    assert.equal(r.result?.outcome, "schema-unsupported")
    assert.deepEqual(r.result?.missing, ["ZDURATION", "ZENCRYPTEDTITLE"])
    assert.ok(r.result?.found.ZCLOUDRECORDING.includes("ZTITLE"))
    assert.deepEqual(fs.readdirSync(path.join(cOf(sb2.home), "export")), [])
    assert.deepEqual(fs.readdirSync(path.join(cOf(sb2.home), "tmp")), [])
  })

  test("line 11: a store the helper cannot read answers refused, and nothing is left in tmp/", () => {
    const sb2 = sandbox()
    syntheticStore(sb2.home)
    const db = path.join(storeOf(sb2.home), "CloudRecordings.db")
    fs.chmodSync(db, 0o000)
    try {
      for (const verb of ["probe", "list"]) {
        const r = variantRun(sb2, verb, ["--folder", "Meetings"])
        assert.equal(r.status, 0)
        assert.deepEqual([r.result?.outcome, r.result?.reason], ["refused", "EACCES"])
        assert.equal(r.result?.memos, undefined)
      }
      assert.deepEqual(fs.readdirSync(path.join(cOf(sb2.home), "tmp")), [])
    } finally {
      fs.chmodSync(db, 0o644)
    }
  })

  test("line 11: injected code: the variant signed as build.sh signs, started through launchd, runs none of it", async t => {
    assert.ok(launchdReachable(), "the user's launchd domain cannot be reached here: the injection test cannot run")
    const lib = injectLibrary(path.join(sb.dir, "inject"))
    const hardened = copyHelper(buildLogicVariant())
    assert.equal(flags(hardened), "adhoc,runtime")
    assert.equal(entitlements(hardened), "")
    // the control: the same bytes signed ad hoc without the runtime flag, which macOS lets a library into
    const control = copyHelper(buildLogicVariant())
    assert.equal(spawnSync("codesign", ["--force", "-s", "-", control]).status, 0)
    assert.ok(!flags(control)?.split(",").includes("runtime"))
    const start = async (program: string, name: string) => {
      const job = nextJob()
      const marker = path.join(sb.dir, `marker-${name}`)
      const ran = await launchOnce({
        program,
        args: ["probe", "--job", job, "--folder", "Meetings", "--test-home", sb.home],
        env: { DYLD_INSERT_LIBRARIES: lib, INJECT_MARKER: marker },
        done: path.join(cOf(sb.home), "run", `${job}.json`),
      })
      assert.ok(ran?.finished, `the ${name} helper did not finish as a launchd job`)
      assert.ok(ran.label.startsWith("dev.dreamteamer.test."), ran.label)
      return { marker, result: readJSON(path.join(cOf(sb.home), "run", `${job}.json`)) }
    }
    const h = await start(hardened, "hardened")
    assert.equal(h.result.outcome, "ok")
    const ctl = await start(control, "control")
    assert.equal(ctl.result.outcome, "ok")
    assert.ok(fs.existsSync(ctl.marker), "the control's injection did not run: the test would prove nothing")
    assert.deepEqual(loadedJobs(`${TEST_JOB_PREFIX}${process.pid}.`), [], "a test job is still loaded")
    const protection = systemProtection(spawnRun())
    if (protection.state === "on") {
      assert.ok(!fs.existsSync(h.marker), "injected code ran inside the hardened helper under launchd")
      return
    }
    // where System Integrity Protection is off macOS does not enforce the hardened runtime: say what is true
    assert.equal(
      protection.state,
      "off",
      `macOS did not say whether System Integrity Protection is on: ${protection.said}`
    )
    assert.ok(fs.existsSync(h.marker), "protection is reported off and the injection did not run: measure again")
    const said =
      "NOT PROVEN HERE: System Integrity Protection is off on this machine, so macOS does not enforce the hardened runtime; refusal of injected code is proven only on a Mac where it is on"
    t.diagnostic(said)
    process.stdout.write(`::warning title=connectors-macos::${said}\n`)
  })
})

// ── line 9: only the folder the setting chooses leaves the store (amendment A, spec 23.2) ─────────────

describe("line 9: only the chosen folder, or every folder, leaves the synthetic store", { skip: macOnly }, () => {
  let sb: Sandbox
  before(() => {
    sb = sandbox()
    syntheticStore(sb.home)
  })
  const live = (pred: (m: (typeof MEMOS)[number]) => boolean) =>
    MEMOS.filter(m => !m.deleted && pred(m))
      .map(m => m.id)
      .sort()

  test("line 9: --folder Meetings lists the live memos of Meetings only: never another folder, Recently Deleted, or a lookalike", () => {
    const r = variantRun(sb, "list", ["--folder", "Meetings"])
    assert.equal(r.status, 0, r.stdout)
    assert.equal(r.result?.outcome, "ok")
    assert.deepEqual(
      ids(r.result),
      live(m => m.folder === 1)
    )
    const text = fs.readFileSync(path.join(cOf(sb.home), "run", `${r.job}.json`), "utf8")
    for (const m of MEMOS.filter(m => m.folder !== 1 || m.deleted)) {
      assert.ok(!text.includes(m.id), `${m.id} (folder ${m.folder}) is in the list`)
      assert.ok(!text.includes(m.title), `a title of folder ${m.folder} is in the list`)
    }
    for (const name of [FOLDERS[2], FOLDERS[4]])
      assert.ok(!text.includes(name), `the folder name ${JSON.stringify(name)} is in the list`)
  })

  test("line 9: --folder Personal lists only Personal's live memos (no prefix rule any more)", () => {
    const r = variantRun(sb, "list", ["--folder", "Personal"])
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(ids(r.result), ["P-ONE"])
    assert.deepEqual(r.result?.folder, { name: "Personal", exists: true })
  })

  test("line 9: --all-folders lists every live memo, the one in no folder included, and never one in Recently Deleted", () => {
    const r = variantRun(sb, "list", ["--all-folders"])
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(
      ids(r.result),
      live(() => true)
    )
    assert.ok(ids(r.result).includes("Z-NOFOLDER"))
    assert.ok(!ids(r.result).includes("M-DELETED"))
    assert.deepEqual(r.result?.folder, { all: true, exists: true })
  })

  test("line 9: --folder and --all-folders together, or neither, answer bad-argument before anything is read", () => {
    for (const args of [
      ["list", "--job", "j", "--folder", "Meetings", "--all-folders"],
      ["list", "--job", "j", "--all-folders", "--folder", "Meetings"],
      ["probe", "--job", "j"],
      ["list", "--job", "j"],
      ["export", "--job", "j", "--id", "M-ONE"],
      ["list", "--job", "j", "--all-folders", "--all-folders"],
      ["list", "--job", "j", "--all-folders", "x"],
    ]) {
      const r = startHelper(buildLogicVariant(), [...args, "--test-home", sb.home], sandboxed({ ...sb.env }))
      assert.equal(r.status, 2, `${args.join(" ")}: exit ${r.status} ${r.stdout}`)
      assert.equal(JSON.parse(r.stdout).outcome, "bad-argument", args.join(" "))
    }
  })

  test("line 9: a folder name with a control character, an empty one, or one over 255 characters answers bad-argument", () => {
    const db = path.join(storeOf(sb.home), "CloudRecordings.db")
    fs.chmodSync(db, 0o000) // had the store been opened, the answer would be `refused`
    try {
      for (const folder of ["Meetings\u0007", "Meet\nings", "Meetings\u007f", "\u0085Meetings", "", "x".repeat(256)]) {
        const r = startHelper(
          buildLogicVariant(),
          ["list", "--job", "j", "--folder", folder, "--test-home", sb.home],
          sandboxed({ ...sb.env })
        )
        assert.equal(r.status, 2, `${JSON.stringify(folder)}: exit ${r.status} ${r.stdout}`)
        assert.equal(JSON.parse(r.stdout).outcome, "bad-argument", JSON.stringify(folder))
      }
      // 255 characters is a name like any other: read, and not there
      const long = variantRun(sb, "list", ["--folder", "é".repeat(255)])
      assert.equal(long.status, 0, long.stdout)
      assert.equal(long.result?.outcome, "refused", "the store was not opened for a 255-character name")
    } finally {
      fs.chmodSync(db, 0o644)
    }
  })

  test("line 9: export answers out-of-scope, with the id alone, for an evicted id under --all-folders and another folder's under --folder", () => {
    const all = variantRun(sb, "export", ["--all-folders", "--id", "M-DELETED", "--id", "NO-SUCH-MEMO"])
    assert.equal(all.result?.outcome, "ok", all.stdout)
    assert.deepEqual(all.result?.results, [
      { id: "M-DELETED", state: "out-of-scope" },
      { id: "NO-SUCH-MEMO", state: "out-of-scope" },
    ])
    const foreign = ["P-ONE", "N-ONE", "X-ONE", "Z-NOFOLDER", "M-DELETED"]
    const named = variantRun(sb, "export", ["--folder", "Meetings", ...foreign.flatMap(id => ["--id", id])])
    assert.deepEqual(
      named.result?.results,
      foreign.map(id => ({ id, state: "out-of-scope" }))
    )
    assert.ok(!fs.existsSync(path.join(cOf(sb.home), "export", named.job)))
    // every folder exports a memo in no folder
    const unfiled = variantRun(sb, "export", ["--all-folders", "--id", "Z-NOFOLDER"])
    assert.equal(unfiled.result?.results?.[0]?.state, "exported")
  })

  test("line 9: exact name: Meetings is not meetings, Meetings Northwind or 'Meetings '; a decomposed Café reads the NFC folder; '*' is a name", () => {
    const sb2 = sandbox()
    syntheticStore(
      sb2.home,
      [
        { id: "M-ONE", folder: 1, title: "one" },
        { id: "N-ONE", folder: 2, title: "two" },
        { id: "C-ONE", folder: 3, title: "three" },
        { id: "S-ONE", folder: 4, title: "four" },
        { id: "T-ONE", folder: 5, title: "five" },
      ],
      { 1: "Meetings", 2: "Meetings Northwind", 3: "Café".normalize("NFC"), 4: "Meetings ", 5: "*" }
    )
    const listOf = (folder: string) => variantRun(sb2, "list", ["--folder", folder]).result
    assert.deepEqual(ids(listOf("Meetings")), ["M-ONE"])
    assert.equal(listOf("meetings")?.folder?.exists, false)
    assert.deepEqual(ids(listOf("meetings")), [])
    assert.deepEqual(ids(listOf("Meetings Northwind")), ["N-ONE"])
    assert.deepEqual(ids(listOf("Meetings ")), ["S-ONE"])
    assert.deepEqual(ids(listOf("Café")), ["C-ONE"])
    assert.deepEqual(ids(listOf("*")), ["T-ONE"], "a folder named * is read by its name, alone, only by --folder")
  })

  test("line 9: probe answers the named folder's count, or the whole store's with --all-folders, the count of folders, and whether a folder named * exists; never a folder's name", () => {
    const r = variantRun(sb, "probe", ["--folder", "Meetings"])
    assert.equal(r.result?.outcome, "ok")
    assert.equal(r.result?.store, "readable")
    assert.deepEqual(r.result?.folder, { name: "Meetings", exists: true, memos: 8 })
    assert.equal(r.result?.folders, 4)
    assert.equal(r.result?.star_folder, false)
    assert.equal(r.result?.prefixed, undefined, "probe lists folder names by a prefix that is gone")
    const text = JSON.stringify(r.result)
    for (const name of [FOLDERS[2], FOLDERS[3], FOLDERS[4]]) assert.ok(!text.includes(name), `probe names ${name}`)
    const all = variantRun(sb, "probe", ["--all-folders"])
    assert.equal(all.result?.outcome, "ok")
    assert.deepEqual(all.result?.folder, { all: true, exists: true, memos: live(() => true).length })
    const sb2 = sandbox()
    syntheticStore(sb2.home, [{ id: "T-ONE", folder: 1, title: "t" }], { 1: "*" })
    assert.equal(variantRun(sb2, "probe", ["--all-folders"]).result?.star_folder, true)
  })
})

// ── what the helper exports, and when ─────────────────────────────────────────────────────────────────

describe("the helper's settle rule and its export", { skip: macOnly }, () => {
  let sb: Sandbox
  before(() => {
    sb = sandbox()
    syntheticStore(sb.home)
  })

  test("list gives each memo its file state, and the count of other memos sharing its second", () => {
    const r = variantRun(sb, "list", ["--folder", "Meetings"])
    const by = Object.fromEntries(r.result?.memos.map((m: any) => [m.id, m]))
    assert.equal(by["M-ONE"].file_state, "settled")
    assert.equal(by["M-QTA"].file_state, "settled")
    assert.equal(by["M-QTA"].ext, "qta")
    assert.equal(by["M-RECORDING"].file_state, "unsettled")
    assert.equal(by["M-FRESH"].file_state, "unsettled")
    assert.equal(by["M-ICLOUD"].file_state, "absent")
    assert.equal(by["M-ONE"].title, MEMOS[0].title)
    assert.match(by["M-ONE"].started, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    assert.equal(by["M-ONE"].duration, 3)
    assert.equal(by["M-ONE"].size, fs.statSync(path.join(storeOf(sb.home), "M-ONE.m4a")).size)
    assert.equal(by["M-ONE"].shared_instant, 0)
  })

  test("export copies a settled memo whole with its sha256, and refuses one still settling", () => {
    const r = variantRun(sb, "export", [
      "--folder",
      "Meetings",
      "--id",
      "M-ONE",
      "--id",
      "M-RECORDING",
      "--id",
      "M-FRESH",
      "--id",
      "M-ICLOUD",
    ])
    const results = r.result?.results
    const source = path.join(storeOf(sb.home), "M-ONE.m4a")
    assert.deepEqual(results[0], {
      id: "M-ONE",
      state: "exported",
      size: fs.statSync(source).size,
      sha256: sha256(source),
    })
    assert.deepEqual(results.slice(1), [
      { id: "M-RECORDING", state: "unsettled" },
      { id: "M-FRESH", state: "unsettled" },
      { id: "M-ICLOUD", state: "absent" },
    ])
    assert.deepEqual(fs.readdirSync(path.join(cOf(sb.home), "export", r.job)), ["M-ONE.m4a"])
    assert.equal(sha256(path.join(cOf(sb.home), "export", r.job, "M-ONE.m4a")), sha256(source))
  })

  test("bad arguments: exit 2, answered before anything is read", () => {
    for (const args of [
      ["list"],
      ["list", "--job", "Bad_Job", "--folder", "Meetings"],
      ["list", "--job", "j", "--job", "k", "--folder", "Meetings"],
      ["list", "--job", "j", "--folder"],
      ["export", "--job", "j", "--folder", "Meetings"],
      ["export", "--job", "j", "--folder", "Meetings", "--id", "a/b"],
      ["export", "--job", "j", "--folder", "Meetings", "--id", "AB", "--id", "ab"],
      [
        "export",
        "--job",
        "j",
        "--folder",
        "Meetings",
        ...Array.from({ length: 51 }, (_, i) => ["--id", `m${i}`]).flat(),
      ],
      ["probe", "--job", "j", "--folder", "Meetings", "--path", "/"],
      ["copy", "--job", "j"],
    ]) {
      const r = startHelper(buildLogicVariant(), [...args, "--test-home", sb.home], sandboxed({ ...sb.env }))
      assert.equal(r.status, 2, `${args.join(" ")}: exit ${r.status} ${r.stdout}`)
      assert.equal(JSON.parse(r.stdout).outcome, "bad-argument")
    }
  })
})
