// CONNECTORS-MACOS 0.4.0 (cr-modules-020, spec 8.1, 13, 14, 23): what the package tells a person and a session.
//
// line 17: the README, SETUP.md and the skill give the same six numbered lists — install to the first copy,
// switching on, switching off, moving intake, from 0.2.0, uninstalling with the grant taken back — and removing any
// one step of any list fails the check (each list's check is run here on every list with one step taken out).
// line 23: before the grant step, the README and SETUP.md say what the grant exposes, in 8.1's words with its fourth
// bullet replaced by 23.3's. line 24: the three docs carry the folder table of 23.1, the quoted `.env` line and the
// default. The rest: the command starts the step and holds no procedure; the skill forbids a session the person's
// acts; the package ships one program, the frozen helper, and nothing that runs by itself.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { cleanupSandboxes } from "./helpers.ts"
import {
  virginWorkspace,
  installPacked,
  closure,
  run,
  pkgOf,
  packedFiles,
  cleanup,
} from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)
const MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => fs.readFileSync(path.join(MODULE, rel), "utf8")
const flat = (text: string) => text.replace(/\s+/g, " ")
const DOCS: Record<string, string> = {
  README: read("README.md"),
  "SETUP.md": read("SETUP.md"),
  skill: read("skills/importing-voice-memos/SKILL.md"),
}

/** The text under a heading of any level (`## ` to `#### `), up to the next heading of the same level or higher. */
export function section(doc: string, heading: string): string {
  const lines = doc.split("\n")
  const at = lines.findIndex(l => /^#{2,4} /.test(l) && l.replace(/^#+ /, "").trim() === heading)
  assert.ok(at >= 0, `no heading "${heading}"`)
  const level = /^#+/.exec(lines[at])![0].length
  const end = lines.findIndex((l, i) => i > at && new RegExp(`^#{1,${level}} `).test(l))
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n")
}

/** A section's numbered steps: a line `N. …` and the indented lines that continue it, up to a blank line. */
export function steps(text: string): string[] {
  const out: string[] = []
  let cur: string[] | null = null
  for (const line of text.split("\n")) {
    if (/^\d+\. /.test(line)) {
      if (cur) out.push(cur.join("\n"))
      cur = [line]
    } else if (cur && /^\s+\S/.test(line)) cur.push(line)
    else if (cur) {
      out.push(cur.join("\n"))
      cur = null
    }
  }
  if (cur) out.push(cur.join("\n"))
  return out
}

type Step = { name: string; all: RegExp[] }
const S = (name: string, ...all: RegExp[]): Step => ({ name, all })

/** The six lists of line 17, each step with what it must say. The same in the README, SETUP.md and the skill. */
export const LISTS: Record<string, Step[]> = {
  "From install to the first copy": [
    S("install and compile", /dt install @dreamteamer\/connectors-macos/, /dt compile/),
    S("setup places the helper and prints its path and sha256", /npx dt-voice-memos setup`/, /prints its path/),
    S("compare the sha256 with the README at the release tag", /[Cc]ompare the sha256/, /release tag/),
    S(
      "the grant step, to that one file",
      /Privacy & Security → Full Disk Access → \*\*\+\*\*/,
      /⌘⇧G/,
      /switch its entry on/,
      /never to Terminal/
    ),
    S("the folder", /folder named `Meetings`/, /VOICE_MEMOS_FOLDER/),
    S("the first read", /The first read/, /--dry-run/, /Exit 0/),
    S("the first copy, and --since for what was there", /The first copy/, /\/process-new-meetings/, /--since/),
    S("dt doctor", /dt doctor/, /macos-voice-memos/),
  ],
  "Switching automatic intake on": [
    S("one Mac, set up to the first read", /one Mac that will hold intake/, /first read/),
    S("git pull", /`git pull`/),
    S("auto on and the word ON", /npx dt-voice-memos auto on`/, /type `ON`/),
    S("the Login Items notice", /background item was added/, /Login Items/),
    S("the commit and push of the intake file", /git add voice-memos-intake\.json && git commit/, /git push/),
    S("auto status and the doctor", /auto status`/, /dt doctor/),
  ],
  "Switching it off": [
    S("auto off", /npx dt-voice-memos auto off`/),
    S("the commit and push of the intake file", /git add voice-memos-intake\.json && git commit/, /git push/),
    S("the spool filed", /\/process-new-meetings/, /spool/),
  ],
  "Moving intake to another Mac": [
    S("the old Mac's spool filed", /\/process-new-meetings/, /spool is filed/),
    S("auto off on the old Mac", /npx dt-voice-memos auto off`/),
    S("the commit and push from the old Mac", /[Cc]ommit and push the intake file it changed/),
    S("git pull on the new Mac", /`git pull`/),
    S("the new Mac set up to the first read", /From install to the first copy/, /first read/),
    S("auto on and ON on the new Mac", /npx dt-voice-memos auto on`/, /`ON`/),
    S("the Login Items notice", /Login Items/),
    S("the commit and push from the new Mac", /commit and push the intake file, as `auto on` prints it/),
  ],
  "From 0.2.0 (or 0.1.x)": [
    S("every workspace on 0.4.0 before RETIRE", /[Uu]pgrade every workspace on this Mac/, /0\.4\.0 first/),
    S("setup names the earlier helper", /npx dt-voice-memos setup`/, /earlier one/),
    S("compare the sha256", /[Cc]ompare the sha256/),
    S("the grant step, to the new helper", /Full Disk Access to the new helper/, /dt-voice-memos-helper/),
    S("the folder: every folder is a line of .env", /VOICE_MEMOS_FOLDER="\*"/),
    S("the first read", /The first read/, /--dry-run/, /exits 0/),
    S("the first copy in every workspace", /`\/fetch-voice-memos`/, /not `--dry-run`/, /every workspace/),
    S("the old entry removed", /`voice-memos-helper`/, /Full Disk/, /−/),
    S("setup run again to retire", /npx dt-voice-memos setup` again/, /`RETIRE`/, /`FORGET`/),
    S("the doctor's earlier-helper row", /`earlier helper` row/, /`ready`/),
  ],
  "Uninstall, and taking the grant back": [
    S("the spool filed first", /\/process-new-meetings/, /--discard-spool/),
    S("uninstall and UNINSTALL", /npx dt-voice-memos uninstall`/, /`UNINSTALL`/),
    S("the intake file committed", /voice-memos-intake\.json/, /commit and push/),
    S(
      "the grant taken back",
      /Full Disk Access/,
      /`dt-voice-memos-helper`/,
      /\*\*−\*\*/,
      /grant lasts until you remove it/
    ),
    S(
      "the package removed from the workspace",
      /npm uninstall @dreamteamer\/connectors-macos/,
      /`dt compile`/,
      /no verb that removes a module/
    ),
  ],
}

/** What is wrong with a list: numbering not 1..n, a step missing or out of order, a step too many. */
export function listErrors(list: string[], want: Step[]): string[] {
  const errors: string[] = []
  list.forEach((s, i) => {
    if (Number(/^\d+/.exec(s)?.[0]) !== i + 1) errors.push(`step ${i + 1} is numbered ${/^\d+/.exec(s)?.[0]}`)
  })
  if (list.length !== want.length) errors.push(`${list.length} steps, ${want.length} wanted`)
  let at = 0
  for (const w of want) {
    const found = list.findIndex((s, i) => i >= at && w.all.every(re => re.test(flat(s))))
    if (found < 0) errors.push(`no step "${w.name}" (in order)`)
    else at = found + 1
  }
  return errors
}

/** The list with step `i` taken out and the rest renumbered, as an editor who dropped a step would leave it. */
const without = (list: string[], i: number) =>
  list.filter((_, j) => j !== i).map((s, k) => s.replace(/^\d+\./, `${k + 1}.`))

for (const [doc, text] of Object.entries(DOCS))
  describe(`line 17: ${doc}: six numbered lists, none missing a step`, () => {
    for (const [heading, want] of Object.entries(LISTS)) {
      test(`line 17: ${doc}: "${heading}" has its ${want.length} steps, in order`, () => {
        assert.deepEqual(listErrors(steps(section(text, heading)), want), [])
      })
      test(`line 17: ${doc}: "${heading}" with any one step removed fails the check`, () => {
        const list = steps(section(text, heading))
        for (let i = 0; i < list.length; i++)
          assert.notDeepEqual(listErrors(without(list, i), want), [], `step ${i + 1} removed still passes`)
      })
    }
    test(`line 17: ${doc}: moving intake says how to take it over when the old Mac is gone`, () => {
      const t = flat(section(text, "Moving intake to another Mac"))
      assert.match(t, /npx dt-voice-memos auto on --take-over/)
      assert.match(t, /`TAKE OVER`/)
      assert.match(t, /gone, lost or wiped/)
      // test-stage finding: on a new Mac the first read stops at the intake file; the take-over makes the read itself
      assert.match(t, /the first read \(`--dry-run`\) on the new Mac reads nothing/)
      assert.match(t, /its own read is the first read/)
      assert.match(t, /refused \(the grant is not on yet\) it switches nothing on/)
    })
    test(`line 17: ${doc}: from 0.2.0, the order is grant, read, then retire`, () => {
      const list = steps(section(text, "From 0.2.0 (or 0.1.x)")).map(flat)
      const at = (re: RegExp) => list.findIndex(s => re.test(s))
      assert.ok(at(/new helper/) < at(/The first read/), "the grant comes before the first read")
      assert.ok(at(/The first read/) < at(/`RETIRE`/), "the first read comes before RETIRE")
      assert.ok(at(/0\.4\.0 first/) < at(/`RETIRE`/), "every workspace is upgraded before RETIRE")
      // test-stage finding: FORGET waits for a real run in every workspace, and the list had none
      assert.ok(at(/not `--dry-run`/) > at(/The first read/), "the first copy comes after the first read")
      assert.ok(at(/not `--dry-run`/) < at(/`FORGET`/), "the first copy comes before FORGET")
    })
  })

test("line 17: the list check itself fails on a renumbering gap and on a step out of order", () => {
  const list = steps(section(DOCS.README, "Switching it off"))
  assert.notDeepEqual(listErrors([list[0], list[2].replace(/^3\./, "2.")], LISTS["Switching it off"]), [])
  assert.notDeepEqual(
    listErrors([list[1].replace(/^2\./, "1."), list[0].replace(/^1\./, "2."), list[2]], LISTS["Switching it off"]),
    []
  )
  assert.notDeepEqual(listErrors([list[0], list[2]], LISTS["Switching it off"]), [])
})

// ── line 23: what the grant exposes, before the grant step ────────────────────────────────────────────
const GRANT_SENTENCES = [
  // 8.1, first bullet
  "Full Disk Access goes to one file, `dt-voice-memos-helper`, in a folder of its own under your Application Support: not to the agent's app, a terminal, `node` or the package folder.",
  "It is the only part of the modules family that asks for it, and nothing works without your switching it on.",
  // 8.1, second
  "Why Full Disk Access: without it macOS refuses the read; with it the read works.",
  "A narrower route (a sandboxed program reading a folder you pick once) was not tried.",
  // 8.1, third
  // decision 15 of cr-modules-020: one helper, two verbs, granted once
  "What keeps the grant narrow is the program: five verbs, two places read (the Voice Memos store, and screenshots at the top level of your Desktop), no path taken, writes only inside its own folder, signed so no other code can be loaded into it.",
  // 23.3, which replaces 8.1's fourth bullet
  "What any program running as you can get through the helper: the titles, dates and lengths of every live memo in Voice Memos, and a copy of any of them — memos whose title starts with your personal marker included, whatever `VOICE_MEMOS_FOLDER` says.",
  "The setting chooses what this package copies; it is not a wall between your programs.",
  "A person who needs that wall should not install this unit.",
  "And the screenshots macOS took that sit at the top level of your Desktop, created in the last 14 days, a day at a time: nothing in a Desktop subfolder, in Documents, in Pictures or in a Photos library, and no other file.",
  // 8.1, fifth
  "The grant is tied to the exact file. A different file at the same path is not granted.",
  "The grant lasts until you remove it: `npx dt-voice-memos uninstall` deletes the helper and names the entry to remove.",
]

for (const doc of ["README", "SETUP.md"])
  test(`line 23: ${doc}: before the grant step, it says what any program of the user can get through the helper`, () => {
    const text = DOCS[doc]
    const grant = steps(section(text, "From install to the first copy")).find(s => /⌘⇧G/.test(s))
    assert.ok(grant, "no grant step")
    const whole = flat(text)
    const grantAt = whole.indexOf(flat(grant))
    assert.ok(grantAt > 0)
    for (const sentence of GRANT_SENTENCES) {
      const at = whole.indexOf(sentence)
      assert.ok(at >= 0, `missing: ${sentence}`)
      assert.ok(at < grantAt, `after the grant step: ${sentence}`)
    }
    const exposes = flat(section(text, "What the grant exposes"))
    assert.doesNotMatch(
      exposes,
      /Meetings <rest>|prefix/,
      "the grant text of the prefix rule, which amendment A replaced"
    )
    assert.match(exposes, /every live memo/)
  })

// ── line 24: the folder, the same in every doc ────────────────────────────────────────────────────────
for (const [doc, text] of Object.entries(DOCS))
  test(`line 24: ${doc}: the folder table of 23.1, the quoted .env line, the default Meetings, and auto on to change the agent's folder`, () => {
    const table = section(text, "The folder")
    assert.match(table, /^\| unset, empty, or spaces only \| the folder named exactly `Meetings` \(the default\) \|$/m)
    assert.match(table, /^\| `\*` \| every live memo: every folder, and memos in no folder \|$/m)
    assert.match(table, /^\| any other text \| the one folder whose name equals it exactly, .*\|$/m)
    assert.match(table, /^VOICE_MEMOS_FOLDER="\*"$/m)
    assert.match(flat(table), /Recently Deleted is never read/)
    assert.match(flat(text), /run `npx dt-voice-memos auto on` again, and type `ON`, to change it/)
    assert.match(flat(text), /Automatic intake is off on every Mac until you switch it on/)
  })

// ── SETUP.md: the doctor's rows ───────────────────────────────────────────────────────────────────────
test("SETUP.md names every row the doctor prints in 0.4.0, and none of Release 1's", () => {
  const rows = section(DOCS["SETUP.md"], "The rows")
  for (const title of [
    "platform",
    "tools",
    "helper",
    "earlier helper",
    "system protection",
    "Voice Memos folder",
    "Voice Memos access",
    "automatic intake",
    "intake Mac",
    "spool",
  ])
    assert.match(rows, new RegExp(`^\\| \`${title}\` \\|`, "m"), title)
  assert.doesNotMatch(rows, /helper hardening|harden --resign|not built on this Mac/)
})

test("no doc names a home path, and none proposes Full Disk Access for anything but the helper", () => {
  for (const [doc, text] of Object.entries({
    ...DOCS,
    command: read("commands/fetch-voice-memos.command.md"),
  })) {
    assert.doesNotMatch(text, /\/Users\/|\/home\/|\$HOME\b/, doc)
    for (const line of flat(text).split(/(?<=\.) /))
      if (/[Gg]rant Full Disk Access to/.test(line)) assert.match(line, /helper|that one file/, `${doc}: ${line}`)
    assert.doesNotMatch(text, /csrutil disable|disable System Integrity/i, doc)
  }
})

test("the README names the helper's pinned sha256, so a person can compare what setup printed", () => {
  const lock = JSON.parse(read("helper/helper.lock.json"))
  assert.match(section(DOCS.README, "The helper"), new RegExp(`sha256 ${lock.sha256}`))
})

// ── the command and the skill ─────────────────────────────────────────────────────────────────────────
describe("the command and the skill", () => {
  const command = read("commands/fetch-voice-memos.command.md")
  const [, front, body] = command.split(/^---\s*$/m)
  const skill = DOCS.skill

  test("the command is /fetch-voice-memos, with the step's two flags as its hint", () => {
    assert.match(front, /^name: fetch-voice-memos$/m)
    assert.match(front, /^description: \S/m)
    assert.match(front, /^argument-hint: "\[--dry-run\] \[--since YYYY-MM-DD\]"$/m)
  })
  test("it opens by saying setup, auto on, auto off and uninstall are a person's acts a session never runs", () => {
    const opening = flat(body.trim().split(/\n\s*\n/)[0])
    for (const verb of ["setup", "auto on", "auto off", "uninstall"]) assert.match(opening, new RegExp(verb))
    assert.match(opening, /a person's/)
    assert.match(opening, /never run/)
  })
  test("it runs the step by name with the arguments it was given, and holds no procedure of its own", () => {
    assert.match(body, /dt run @dreamteamer\/connectors-macos voice-memos-step \$ARGUMENTS/)
    assert.match(body, /`importing-voice-memos`/)
    assert.doesNotMatch(body, /^\d+\. /m, "a numbered procedure belongs in the skill")
    assert.ok(body.trim().split("\n").length <= 16, "the command is the entry point, not the procedure")
  })
  test("the skill says what the step's exits and its skipped, refused and blocked lines mean", () => {
    const table = section(skill, "What it prints, and what to do")
    for (const exit of ["0", "2", "3", "4", "5", "6", "7"])
      assert.match(table, new RegExp(`\\*\\*exit ${exit}\\*\\*`), `exit ${exit}`)
    for (const said of [
      "voice memos: skipped",
      "voice memos: refused",
      "intake is held by",
      "blocked: this Mac's state came from another Mac",
      "automatic intake reads",
    ])
      assert.ok(table.includes(said), said)
    assert.match(flat(skill), /goes on with the inbox as it is/)
  })
  test("the skill forbids a session the person's acts, their typed words, and any act on the helper", () => {
    const dont = flat(section(skill, "Don't"))
    for (const verb of ["setup", "auto on", "auto off", "uninstall", "spool discard", "folder release"])
      assert.match(dont, new RegExp(`npx dt-voice-memos ${verb}`), verb)
    for (const word of ["ON", "TAKE OVER", "RETIRE", "FORGET", "UNINSTALL", "DISCARD"])
      assert.match(dont, new RegExp(`\`${word}\``), word)
    assert.match(dont, /`script`|pseudo-terminal/)
    assert.match(dont, /[Nn]ever place, move, replace, sign, `chmod` or delete the helper/)
    assert.match(dont, /Full Disk Access to anything but the helper/)
    assert.match(dont, /memo's title/)
  })
  test("the skill runs the step, and says the lists are the person's", () => {
    assert.match(skill, /dt run @dreamteamer\/connectors-macos voice-memos-step/)
    assert.match(flat(section(skill, "The person's steps")), /a session runs none of/)
  })
})

// ── what ships ─────────────────────────────────────────────────────────────────────────────────────────
describe("what the package ships: one program, the frozen helper; nothing that runs by itself", () => {
  const files = packedFiles("connectors-macos")
  const pkg = pkgOf("connectors-macos")

  test("the tarball holds the helper and its lock, the agent's code, and no plist", () => {
    assert.ok(files.length > 5, "the pack listed nothing")
    assert.deepEqual(
      files.filter(f => /\.plist$/i.test(f)),
      []
    )
    for (const f of [
      "helper/dt-voice-memos-helper",
      "helper/helper.lock.json",
      "helper/main.swift",
      "dist/lib/voiceMemos/auto.js",
      "dist/bin/voice-memos-tick.js",
      "dist/bin/dt-voice-memos.js",
      "commands/fetch-voice-memos.command.md",
      "skills/importing-voice-memos/SKILL.md",
      "README.md",
      "SETUP.md",
    ])
      assert.ok(files.includes(f), `the tarball does not ship ${f}`)
    assert.deepEqual(
      files.filter(f => f.startsWith("helper/slices")),
      [],
      "the slices are assembled, not shipped"
    )
  })
  test("the manifest has the one command, no install script, and says what 0.4.0 does", () => {
    assert.deepEqual(Object.keys(pkg.bin ?? {}), ["dt-voice-memos"])
    for (const hook of ["preinstall", "install", "postinstall", "prepare"])
      assert.ok(!(hook in (pkg.scripts ?? {})), `the manifest carries a ${hook} script`)
    assert.equal(pkg.dreamteamer.env, undefined, "an optional key is not declared: the engine would warn")
    const d = flat(pkg.dreamteamer.description)
    assert.match(d, /`\/fetch-voice-memos`/)
    assert.match(d, /off until a person/)
    assert.doesNotMatch(d, /built on the Mac/)
  })
  test("an installed package compiles its command and skill, and holds exactly one program: the helper", () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const compiled = run(root, ["compile"])
    assert.equal(compiled.status, 0, `${compiled.stdout}\n${compiled.stderr}`)
    assert.doesNotMatch(compiled.stderr, /VOICE_MEMOS_FOLDER/, "compile warns about the optional key")
    assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "commands", "fetch-voice-memos.command.md")))
    assert.ok(fs.existsSync(path.join(root, ".dreamteamer", "skills", "importing-voice-memos", "SKILL.md")))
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
    assert.deepEqual(
      programs.map(f => path.relative(installed, f)),
      [path.join("helper", "dt-voice-memos-helper")]
    )
  })
})
