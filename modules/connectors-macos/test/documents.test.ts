// CONNECTORS-MACOS: what the package tells a person and a session, and what it does not ship.
//
// The README is the npm page a person sets the helper up from, so its steps are numbered and whole; it says
// what the grant still allows and how to take it back. The command starts the step and holds no procedure of
// its own; the skill says what each line and exit means and what a session never does. And automatic intake is
// off: the package ships no launchd agent, no program and no install script.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { macOnly, sandbox, cleanupSandboxes, tool } from "./helpers.ts"
import {
  virginWorkspace,
  installPacked,
  closure,
  run,
  pkgOf,
  packedFiles,
  cleanup,
} from "../../../tests/helpers/workspace.ts"
import { atLeast } from "../../../tests/helpers/atLeast.ts"

after(cleanupSandboxes)
after(cleanup)
const MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => fs.readFileSync(path.join(MODULE, rel), "utf8")
const README = read("README.md")
/** The text under a `## ` heading, up to the next one. */
const section = (doc: string, heading: string) => {
  const parts = doc.split(/^## /m)
  const found = parts.find(p => p.startsWith(`${heading}\n`))
  assert.ok(found, `no "## ${heading}" section`)
  return found.slice(heading.length)
}
/** The numbered steps of a section, each with the lines that continue it. */
const steps = (text: string) => text.split(/^(?=\d+\. )/m).filter(s => /^\d+\. /.test(s))
const flat = (text: string) => text.replace(/\s+/g, " ")

test("this is 0.2.0 or later, and the README says from which version the copy asks for a hardened helper", () => {
  assert.ok(atLeast(pkgOf("connectors-macos").version, "0.2.0"), pkgOf("connectors-macos").version)
  assert.match(
    flat(section(README, "If this Mac built the helper with 0.1.x")),
    /From 0\.2\.0 the copy starts only a hardened helper/
  )
  assert.ok(pkgOf("connectors-macos").dreamteamer.description.includes("`/fetch-voice-memos`"))
})

describe("the README: setting up, from install to a first copy", () => {
  const setup = section(README, "Setup, once per Mac")
  const list = steps(setup)

  test("the steps are numbered 1 to 6, in order", () => {
    assert.deepEqual(
      list.map(s => Number(/^\d+/.exec(s)?.[0])),
      [1, 2, 3, 4, 5, 6]
    )
  })
  test("1: install and compile", () => {
    assert.match(list[0], /dt compile/)
  })
  test("2: the dry run builds the helper, signs it, and prints its path", () => {
    assert.match(list[1], /npx dt-voice-memos --dry-run/)
    assert.match(flat(list[1]), /builds the helper/)
    assert.match(flat(list[1]), /hardened runtime/)
    assert.match(flat(list[1]), /prints its path/)
  })
  test("3: the grant goes to that one file, and to nothing else", () => {
    assert.match(list[2], /Full Disk Access/)
    assert.match(flat(list[2]), /that one file/)
    assert.match(flat(list[2]), /never .*(Terminal|terminal)/)
  })
  test("4: the first copy", () => {
    assert.match(list[3], /\/fetch-voice-memos/)
    assert.match(list[3], /\/process-new-meetings/)
  })
  test("5: dt doctor says how it stands", () => {
    assert.match(list[4], /dt doctor/)
    assert.match(list[4], /macos-voice-memos/)
  })
  test("6: VOICE_MEMOS_FOLDER, which is optional, narrows the copy to one folder", () => {
    assert.match(list[5], /VOICE_MEMOS_FOLDER/)
    assert.match(flat(list[5]), /optional/i)
    assert.match(flat(list[5]), /every folder/)
  })
})

describe("the README: a Mac that built the helper with 0.1.x", () => {
  const list = steps(section(README, "If this Mac built the helper with 0.1.x"))

  test("four numbered steps: the report, the re-signing, the entry, the proof", () => {
    assert.deepEqual(
      list.map(s => Number(/^\d+/.exec(s)?.[0])),
      [1, 2, 3, 4]
    )
    assert.match(list[0], /npx dt-voice-memos harden`/)
    assert.doesNotMatch(list[0], /--resign/)
    assert.match(list[1], /npx dt-voice-memos harden --resign/)
    assert.match(flat(list[1]), /[Ii]n a terminal of your own/)
    assert.match(flat(list[1]), /RESIGN/)
    assert.match(flat(list[2]), /off and on/)
    assert.match(list[2], /Full Disk Access/)
    assert.match(list[3], /dt run @dreamteamer\/connectors-macos voice-memos-step --dry-run/)
    assert.match(flat(list[3]), /exit 0|exits 0/)
  })
  test("it says why: the copy refuses a helper that is not hardened, until then", () => {
    const text = flat(section(README, "If this Mac built the helper with 0.1.x"))
    assert.match(text, /copies nothing/)
    assert.match(text, /exit 4|exits 4/)
  })
})

describe("the README: starting over, and taking the grant back", () => {
  test("Start over: delete the helper, build it again with the dry run, switch its entry off and on", () => {
    const text = flat(section(README, "Start over"))
    assert.match(text, /delete the helper/i)
    assert.match(text, /npx dt-voice-memos --dry-run/)
    assert.match(text, /off and on/)
  })
  test("Take the grant back: delete the helper and remove its entry, before uninstalling the package", () => {
    const text = flat(section(README, "Take the grant back"))
    assert.match(text, /delete the helper/i)
    assert.match(text, /remove its entry/i)
    assert.match(text, /Full Disk Access/)
    assert.match(text, /before uninstalling/)
  })
})

describe("the README: what the grant exposes", () => {
  const text = flat(section(README, "What the grant exposes"))

  test("any program of the user can still get the database and the audio of every folder through the helper", () => {
    assert.match(text, /[Aa]ny program running as you can start the helper/)
    assert.match(text, /a copy of the Voice Memos database and of the audio/)
    assert.match(text, /from every folder/)
  })
  test("and files named like them in a folder it names as the store", () => {
    assert.match(text, /`CloudRecordings\.db\*`, `\*\.m4a` and `\*\.qta`/)
    assert.match(text, /any folder it names as the store/)
  })
  test("switching the entry off and on grants whatever file is at the helper's path", () => {
    assert.match(text, /[Ss]witching the entry off and on grants whatever file is at the helper's path at that moment/)
    assert.match(text, /only right after a command of your own built or re-signed the helper/)
  })
  test("what the hardened runtime closes, and that the grant goes to the helper alone", () => {
    assert.match(text, /another program's code running inside the helper/)
    assert.match(text, /not a terminal/)
  })
})

describe("the README: what is not there yet", () => {
  test("Not yet names automatic intake first, and says copying is something a person or the pipeline starts", () => {
    const text = section(README, "Not yet")
    const first = text.split("\n").find(l => /^- /.test(l)) ?? ""
    assert.match(first, /[Aa]utomatic intake/)
    assert.match(flat(text), /no background job/)
  })
  test("the README no longer lists what this version ships as missing", () => {
    const text = flat(section(README, "Not yet"))
    assert.doesNotMatch(text, /a `dt doctor` check of the grant/)
    assert.doesNotMatch(text, /Running inside `\/process-new-meetings` by itself/)
  })
})

describe("the command and the skill", () => {
  const command = read("commands/fetch-voice-memos.command.md")
  const [, front, body] = command.split(/^---\s*$/m)
  const skill = read("skills/importing-voice-memos/SKILL.md")

  test("the command is /fetch-voice-memos, with the step's three flags as its hint", () => {
    assert.match(front, /^name: fetch-voice-memos$/m)
    assert.match(front, /^description: \S/m)
    assert.match(front, /^argument-hint: "\[--dry-run\] \[--since YYYY-MM-DD\] \[--folder <name>\]"$/m)
  })
  test("it opens by saying harden --resign is a person's act a session never runs", () => {
    const opening = flat(body.trim().split(/\n\s*\n/)[0])
    assert.match(opening, /harden --resign/)
    assert.match(opening, /a person's act/)
    assert.match(opening, /never run/)
  })
  test("it runs the step by name with the arguments it was given, and holds no procedure of its own", () => {
    assert.match(body, /dt run @dreamteamer\/connectors-macos voice-memos-step \$ARGUMENTS/)
    assert.match(body, /`importing-voice-memos`/)
    assert.doesNotMatch(body, /^\d+\. /m, "a numbered procedure belongs in the skill")
    assert.ok(body.trim().split("\n").length <= 16, "the command is the entry point, not the procedure")
    assert.doesNotMatch(body, /npx dt-voice-memos(?! harden --resign)/, "the command runs the step, never the tool")
  })
  test("the skill says what exits 0, 3 and 4 and a skipped or refused line mean", () => {
    for (const exit of ["0", "3", "4"])
      assert.match(skill, new RegExp(`\\*\\*${exit}\\*\\*|exit ${exit}|Exit ${exit}`), exit)
    assert.match(skill, /`voice memos: skipped/)
    assert.match(skill, /`voice memos: refused/)
    assert.match(flat(skill), /goes on with the inbox as it is/)
  })
  test("the skill forbids a session to run harden --resign, to type its word, and to rebuild the helper", () => {
    const dont = flat(section(skill, "Don't"))
    assert.match(dont, /[Nn]ever run `npx dt-voice-memos harden --resign`/)
    assert.match(dont, /never type its word/)
    assert.match(dont, /[Nn]ever rebuild/)
    assert.match(dont, /Full Disk Access to anything but the helper/)
  })
  test("the skill runs the step, and names the setup steps a person does once", () => {
    assert.match(skill, /dt run @dreamteamer\/connectors-macos voice-memos-step/)
    assert.match(skill, /\/fetch-voice-memos/)
    assert.match(skill, /npx dt-voice-memos --dry-run/)
    assert.match(skill, /VOICE_MEMOS_FOLDER/)
  })
  test("the skill's setup is numbered from install to a first copy, with the 0.1.x hardening as a step of its own", () => {
    const list = steps(section(skill, "Setup, once per Mac (the person's)")).map(flat)
    assert.match(list[0] ?? "", /^1\. Install: `dt install @dreamteamer\/connectors-macos`, then `dt compile`/)
    assert.ok(
      list.findIndex(s => /npx dt-voice-memos --dry-run/.test(s)) > 0,
      "the build comes after the install, as a step"
    )
    const harden = list.find(s => /0\.1\.x/.test(s)) ?? ""
    assert.match(harden, /npx dt-voice-memos harden --resign/, "the 0.1.x hardening is not a numbered step")
    assert.match(harden, /off and on/)
    assert.match(harden, /a terminal of their own/)
  })
})

describe("automatic intake is off: the package ships nothing that runs by itself", () => {
  const files = packedFiles("connectors-macos")
  const pkg = pkgOf("connectors-macos")

  test("the tarball holds no launchd agent file and no file named for the runner", () => {
    assert.ok(files.length > 5, "the pack listed nothing")
    assert.deepEqual(
      files.filter(f => /\.plist$/i.test(f)),
      []
    )
    // Release 2 (cr-modules-020 Task 4) ships the agent's code, which `auto on` installs and nothing starts by
    // itself; Task 7 rewrites this file for Release 2
    assert.deepEqual(files.filter(f => /auto/i.test(path.basename(f))).sort(), [
      "dist/lib/voiceMemos/auto.d.ts",
      "dist/lib/voiceMemos/auto.js",
    ])
    assert.ok(files.includes("commands/fetch-voice-memos.command.md"), "the tarball does not ship the command")
    assert.ok(files.includes("skills/importing-voice-memos/SKILL.md"), "the tarball does not ship the skill")
  })
  test("the manifest has no script named for the runner and no install script", () => {
    const named = [
      ...Object.keys(pkg.scripts ?? {}),
      ...Object.keys(pkg.dreamteamer.scripts ?? {}),
      ...Object.keys(pkg.bin ?? {}),
    ]
    assert.deepEqual(
      named.filter(n => /auto/i.test(n)),
      []
    )
    for (const hook of ["preinstall", "install", "postinstall", "prepare"])
      assert.ok(!(hook in (pkg.scripts ?? {})), `the manifest carries a ${hook} script`)
    assert.equal(
      pkg.dreamteamer.env,
      undefined,
      "an optional key is not declared: the engine would warn about it at every compile"
    )
  })
  test("an installed package holds the command and the skill compiled, and no program", () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const compiled = run(root, ["compile"])
    assert.equal(compiled.status, 0, `${compiled.stdout}\n${compiled.stderr}`)
    assert.doesNotMatch(compiled.stderr, /VOICE_MEMOS_FOLDER/, "compile warns about the optional key")
    assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "commands", "fetch-voice-memos.command.md")))
    assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "skills", "importing-voice-memos", "SKILL.md")))
    // no Mach-O program in what was installed: the helper is built on the Mac that uses it, never shipped
    const MACH_O = new Set(["feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "bebafeca"])
    const installed = path.join(root, "node_modules", "@dreamteamer", "connectors-macos")
    const walk = (dir: string): string[] =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    const programs = walk(installed).filter(f => {
      const head = Buffer.alloc(4)
      const fd = fs.openSync(f, "r")
      fs.readSync(fd, head, 0, 4, 0)
      fs.closeSync(fd)
      return MACH_O.has(head.toString("hex"))
    })
    // Release 2 (cr-modules-020 Task 1) ships one program, the frozen helper, and no other; Task 7 rewrites this test
    assert.deepEqual(
      programs.map(f => path.relative(installed, f)),
      [path.join("helper", "dt-voice-memos-helper")]
    )
  })
  test("the tool has no `auto` verb: it is an unknown argument, exit 2", { skip: macOnly }, () => {
    const sb = sandbox()
    for (const args of [["auto", "on"], ["auto", "off"], ["auto"]]) {
      const r = tool(sb, args)
      assert.equal(r.status, 2, `${args.join(" ")}: exit ${r.status}`)
      assert.match(r.stderr, /unknown argument: auto/)
    }
    assert.ok(!fs.existsSync(sb.helperDir))
  })
})
