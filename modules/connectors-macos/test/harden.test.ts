// CONNECTORS-MACOS: `dt-voice-memos harden`, for a Mac that built the helper with 0.1.x.
//
// `harden` reports and changes nothing: the helper's path, checksum, flags, whether it is hardened, and whether
// it is byte for byte what this package's source builds. `harden --resign` is the one thing in the package that
// changes a built helper, and only after a word typed on a terminal: re-signing voids the helper's Full Disk
// Access grant until its entry is switched off and on, so it is a person's act. Measured on helpers in a
// temporary folder (test/helpers.ts); the terminal is a pseudo-terminal opened by `expect`, the way a person's
// own terminal is one, and nothing but typing the word there gets past the question.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import {
  TOOL,
  macOnly,
  onPath,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  tool,
  tempDir,
  buildControlHelper,
  buildHardenedHelper,
  buildEntitledHelper,
  buildMarkerHelper,
  sha256,
  flags,
  entitlements,
  type Sandbox,
} from "./helpers.ts"

after(cleanupSandboxes)
const hasRuntime = (file: string) => flags(file)?.split(",").includes("runtime") ?? false
const snapshot = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null)
const said = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`

/** `harden --resign` on a pseudo-terminal, with `word` typed at its question. Output and exit code are the tool's. */
const EXPECT = `
set timeout 120
set word [lindex $argv 0]
spawn -noecho {*}[lrange $argv 1 end]
expect {
  -re {Type RESIGN[^\\r\\n]*: $} { send -- "$word\\r"; exp_continue }
  eof {}
}
lassign [wait] pid spawn_id os_error value
exit $value
`
function onTerminal(sb: Sandbox, word: string, extra: Record<string, string> = {}) {
  const script = path.join(tempDir("dt-voice-memos-expect-"), "type-the-word.exp")
  fs.writeFileSync(script, EXPECT)
  return spawnSync("expect", [script, word, TOOL, "harden", "--resign"], {
    env: sandboxed({ ...sb.env, ...extra }),
    cwd: sb.dir,
    encoding: "utf8",
    timeout: 180_000,
  })
}
const noExpect = !onPath("expect") && "expect is not on PATH: no pseudo-terminal to type the word on"

describe("harden reports, and changes nothing", { skip: macOnly }, () => {
  test("no helper: exit 0, says so, and builds none", () => {
    const sb = sandbox()
    const r = tool(sb, ["harden"])
    assert.equal(r.status, 0, said(r))
    assert.match(r.stdout, /there is no helper at /)
    assert.match(r.stdout, /never builds one/)
    assert.equal(snapshot(sb.helperDir), null, "harden made the helper folder")
  })

  test("a helper built the 0.1.1 way: exit 1, not hardened, its path, checksum and flags, and identical to a fresh build", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const r = tool(sb, ["harden"])
    assert.equal(r.status, 1, said(r))
    assert.ok(r.stdout.includes(sb.helper), "the report does not print the helper's path")
    assert.ok(r.stdout.includes(was), "the report does not print the helper's sha256")
    assert.match(r.stdout, /flags\s+adhoc,linker-signed/)
    assert.match(r.stdout, /not hardened/)
    assert.match(r.stdout, /fresh build\s+identical/)
    assert.match(said(r), /npx dt-voice-memos harden --resign/)
    assert.equal(sha256(sb.helper), was)
    assert.deepEqual(snapshot(sb.helperDir), ["voice-memos-helper"])
  })

  test("a hardened helper: exit 0, hardened, and identical to a fresh build signed the same way", () => {
    const sb = sandbox()
    buildHardenedHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const r = tool(sb, ["harden"])
    assert.equal(r.status, 0, said(r))
    assert.doesNotMatch(r.stdout, /not hardened/)
    assert.match(r.stdout, /^\s*hardened\b/m)
    assert.match(r.stdout, /flags\s+adhoc,runtime/)
    assert.match(r.stdout, /fresh build\s+identical/)
    assert.equal(sha256(sb.helper), was)
  })

  test("another program at the helper's path: the fresh-build line says it differs", () => {
    const sb = sandbox()
    const marker = path.join(sb.dir, "started")
    buildMarkerHelper(sb.helperDir, marker)
    const was = sha256(sb.helper)
    const r = tool(sb, ["harden"])
    assert.equal(r.status, 1, said(r))
    assert.match(r.stdout, /fresh build\s+differs/)
    assert.doesNotMatch(r.stdout, /identical/)
    assert.ok(!fs.existsSync(marker), "harden started the program at the helper's path")
    assert.equal(sha256(sb.helper), was)
  })

  test("the runtime flag together with an entitlement reads not hardened", () => {
    const sb = sandbox()
    buildEntitledHelper(sb.helperDir)
    const r = tool(sb, ["harden"])
    assert.equal(r.status, 1, said(r))
    assert.match(r.stdout, /not hardened/)
    assert.match(r.stdout, /entitlements/)
  })

  test("an argument harden does not know is a usage error, and no flag stands in for the typed word", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    for (const args of [
      ["harden", "--yes"],
      ["harden", "--resign", "--yes"],
      ["harden", "--resign", "--force"],
      ["harden", "--resign", "RESIGN"],
      ["harden", "--dry-run"],
    ]) {
      const r = tool(sb, args)
      assert.equal(r.status, 2, `${args.join(" ")}: exit ${r.status}`)
      assert.ok(r.stderr.includes(`unknown argument: ${args.at(-1)}`), `${args.join(" ")}: ${r.stderr}`)
      assert.equal(sha256(sb.helper), was)
    }
  })
})

describe("harden --resign is a person's act on a terminal", { skip: macOnly }, () => {
  test("with no terminal it changes nothing, says whose act it is, and exits 1", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const r = tool(sb, ["harden", "--resign"])
    assert.equal(r.status, 1, said(r))
    assert.match(said(r), /a person's act/)
    assert.match(said(r), /nothing was changed/)
    assert.equal(sha256(sb.helper), was)
    assert.ok(!hasRuntime(sb.helper))
  })

  test("the word on a pipe, or in a variable, is not the word on a terminal", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const piped = spawnSync(TOOL, ["harden", "--resign"], {
      env: sandboxed({ ...sb.env, RESIGN: "1", CI: "1", VOICE_MEMOS_RESIGN: "RESIGN", DT_YES: "1" }),
      cwd: sb.dir,
      encoding: "utf8",
      input: "RESIGN\nRESIGN\n",
    })
    assert.equal(piped.status, 1, said(piped))
    assert.match(said(piped), /a person's act/)
    assert.equal(sha256(sb.helper), was)
  })

  test("no helper: it says there is nothing to sign and builds none", () => {
    const sb = sandbox()
    const r = tool(sb, ["harden", "--resign"])
    assert.equal(r.status, 0, said(r))
    assert.match(r.stdout, /there is no helper at /)
    assert.equal(snapshot(sb.helperDir), null)
  })

  test("already hardened: nothing to do, with or without a terminal", () => {
    const sb = sandbox()
    buildHardenedHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const r = tool(sb, ["harden", "--resign"])
    assert.equal(r.status, 0, said(r))
    assert.match(r.stdout, /nothing to do/)
    assert.equal(sha256(sb.helper), was)
  })

  test("RESIGN typed on a terminal re-signs in place and says the two steps left", { skip: noExpect }, () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    const r = onTerminal(sb, "RESIGN")
    assert.equal(r.status, 0, said(r))
    // before the question: what is about to happen, and what the switch does
    assert.match(r.stdout, /stops working until/)
    assert.match(r.stdout, /grants whatever file is at this path/)
    assert.ok(hasRuntime(sb.helper), `flags after: ${flags(sb.helper)}`)
    assert.equal(entitlements(sb.helper), "")
    const now = sha256(sb.helper)
    assert.notEqual(now, was)
    // signing is deterministic: the re-signed 0.1.1 build is the build this version makes
    assert.equal(now, sha256(buildHardenedHelper(path.join(sb.dir, "expected"))))
    assert.ok(r.stdout.includes(was) && r.stdout.includes(now), "the checksums before and after are not both printed")
    assert.match(r.stdout, /adhoc,linker-signed/)
    assert.match(r.stdout, /adhoc,runtime/)
    assert.match(r.stdout, /switch the helper's entry off and on/)
    assert.match(r.stdout, /Full Disk Access/)
    assert.match(r.stdout, /dt run @dreamteamer\/connectors-macos voice-memos-step --dry-run/)
    assert.deepEqual(snapshot(sb.helperDir), ["voice-memos-helper"], "re-signing left something beside the helper")
    assert.equal(fs.statSync(sb.helper).mode & 0o111, 0o111, "the helper lost its execute bits")
  })

  test("another word on a terminal changes nothing and exits 1", { skip: noExpect }, () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    for (const word of ["resign", "yes", ""]) {
      const r = onTerminal(sb, word)
      assert.equal(r.status, 1, `typed "${word}": ${said(r)}`)
      assert.match(r.stdout, /nothing was changed/)
      assert.equal(sha256(sb.helper), was)
      assert.ok(!hasRuntime(sb.helper))
    }
  })

  test(
    "a helper that carries an entitlement is hardened by the same act: the entitlement is gone",
    { skip: noExpect },
    () => {
      const sb = sandbox()
      buildEntitledHelper(sb.helperDir)
      const r = onTerminal(sb, "RESIGN")
      assert.equal(r.status, 0, said(r))
      assert.ok(hasRuntime(sb.helper))
      assert.equal(entitlements(sb.helper), "")
    }
  )

  test("codesign fails: nothing is changed, the tool says so and exits 1", { skip: noExpect }, () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    // reads the signature like the real one, and fails to write one
    const bin = path.join(sb.dir, "stand-in")
    fs.mkdirSync(bin)
    fs.writeFileSync(
      path.join(bin, "codesign"),
      '#!/bin/sh\ncase " $* " in *" --force "*) echo "stand-in: cannot sign" >&2; exit 1 ;; esac\nexec /usr/bin/codesign "$@"\n',
      { mode: 0o755 }
    )
    const r = onTerminal(sb, "RESIGN", { PATH: `${bin}${path.delimiter}${sb.env.PATH}` })
    assert.equal(r.status, 1, said(r))
    assert.match(r.stdout, /could not re-sign/)
    assert.match(r.stdout, /nothing was changed/)
    assert.equal(sha256(sb.helper), was)
    assert.deepEqual(snapshot(sb.helperDir), ["voice-memos-helper"])
  })

  test("codesign is not on PATH: nothing is changed, and it is said before any question", () => {
    const sb = sandbox()
    buildControlHelper(sb.helperDir)
    const was = sha256(sb.helper)
    // every program of /usr/bin but codesign
    const bin = path.join(sb.dir, "usr-bin-without-codesign")
    fs.mkdirSync(bin)
    for (const name of fs.readdirSync("/usr/bin"))
      if (name !== "codesign") fs.symlinkSync(path.join("/usr/bin", name), path.join(bin, name))
    const r = tool(sb, ["harden", "--resign"], { PATH: `${bin}${path.delimiter}/bin` })
    assert.equal(r.status, 1, said(r))
    assert.match(said(r), /codesign is not on PATH/)
    assert.match(said(r), /nothing was changed/)
    assert.equal(sha256(sb.helper), was)
  })

  test("a link at the helper's path is never signed through", { skip: noExpect }, () => {
    const sb = sandbox()
    const target = buildControlHelper(path.join(sb.dir, "elsewhere"))
    const was = sha256(target)
    fs.mkdirSync(sb.helperDir, { recursive: true })
    fs.symlinkSync(target, sb.helper)
    const r = onTerminal(sb, "RESIGN")
    assert.equal(r.status, 1, said(r))
    assert.match(r.stdout, /is a link/)
    assert.equal(sha256(target), was)
    assert.ok(fs.lstatSync(sb.helper).isSymbolicLink())
  })
})
