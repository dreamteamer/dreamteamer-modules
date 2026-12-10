// CONNECTORS-MACOS 0.4.0, the command's life on a Mac (cr-modules-020 Task 5; spec 8, 13, 14): acceptance lines 12
// (the placed helper is never touched, and setting up needs no compiler), 13 (from 0.2.0: the old helper, list and
// note at their default paths and where the settings point; RETIRE only after a read by the new helper; FORGET only
// after this workspace took the old ids in), 15 (uninstall refuses while copies wait; the census of the home after the
// last uninstall equals the one before setup) and 22 (uninstalling one workspace leaves another's parts and the
// helper as they were).
//
// Everything runs on a temporary home with a synthetic store. `npx dt-voice-memos` is `run()` of
// bin/dt-voice-memos.ts in this process, the user database's home injected (run as a child on a temporary home, setup
// and auto on refuse, as they must), a terminal and its typed words played by `tty` and `ask`, the helper's logic by
// the logic variant behind the stand-in launcher, and `launchctl` a recording stand-in that never reaches the real
// one (test/fakeMac.ts). The shipped helper is copied as a file and never started.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { macOnly, cleanupSandboxes, workspaceIn, landed, sha256, FROZEN, type SyntheticMemo } from "./helpers.ts"
import { mac, sink, launcherOf, tickOf, agentCalls, SETTLED, type Mac } from "./fakeMac.ts"
import { run, type RunOptions } from "../bin/dt-voice-memos.ts"
import { pinnedSha256 } from "../lib/voiceMemos/engine.ts"
import { agentPlistFile, readAuto } from "../lib/voiceMemos/auto.ts"
import { C, layout, launchAgents, workspaceFiles, workspaceKey, LEGACY } from "../lib/voiceMemos/paths.ts"
import { virginWorkspace, installPacked, closure, run as dt, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

const PIN = pinnedSha256()

interface Said {
  code: number
  out: string
  err: string
  /** every prompt asked, in order, with what was printed before it */
  asked: { prompt: string; before: string }[]
}

/** `npx dt-voice-memos <argv>` on the fake Mac, in `cwd` (its workspace by default). */
async function cli(
  m: Mac,
  argv: string[],
  {
    words = [] as string[],
    terminal = true,
    cwd = m.ws,
    env = m.env,
    pinned = m.pinned as string | null,
    extra = {} as Partial<RunOptions>,
  } = {}
): Promise<Said> {
  const out = sink()
  const err = sink()
  const asked: Said["asked"] = []
  const queue = [...words]
  const code = await run(argv, {
    env,
    platform: "darwin",
    home: m.sb.home,
    cwd,
    out,
    err,
    tty: { in: terminal, out: terminal },
    ask: async prompt => {
      asked.push({ prompt, before: out.text() })
      return queue.shift() ?? ""
    },
    userHome: () => m.sb.home,
    launcher: launcherOf(m),
    pinned,
    hardware: () => m.hw,
    model: () => "Mac15,3",
    uid: 501,
    shipped: FROZEN.binary,
    waitMs: 5_000,
    ...extra,
  })
  return { code, out: out.text(), err: err.text(), asked }
}

/** A fake Mac whose placed helper is gone: what setup finds on a Mac that never ran 0.4.0. */
function bareMac(memos: SyntheticMemo[] = SETTLED): Mac {
  const m = mac(memos)
  fs.rmSync(layout(m.sb.home).helperDir, { recursive: true, force: true })
  return { ...m, pinned: PIN as string }
}

const isLink = (f: string) => {
  try {
    return fs.lstatSync(f).isSymbolicLink()
  } catch {
    return false
  }
}

const identity = (file: string) => {
  const st = fs.statSync(file)
  return { sha256: sha256(file), ino: st.ino, mtimeMs: st.mtimeMs, mode: st.mode }
}

/** A program that leaves a marker when anything starts it: a compiler, a signer, an old helper. */
function markerProgram(file: string, marker: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `#!/bin/sh\necho started >> ${JSON.stringify(marker)}\nexit 0\n`, { mode: 0o755 })
}

/** Every path under a folder with its size (a folder's as `dir`): the census of spec 14 (b). */
function census(root: string, skip: string[] = []): string[] {
  const outList: string[] = []
  const walk = (d: string) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n)
      if (skip.includes(p)) continue
      const st = fs.lstatSync(p)
      outList.push(`${path.relative(root, p)}\t${st.isDirectory() ? "dir" : st.size}`)
      if (st.isDirectory()) walk(p)
    }
  }
  walk(root)
  return outList
}

/** A copy waiting in a workspace's spool: a sidecar and its audio, as the engine leaves them. */
function waitingCopy(m: Mac, key: string, id = "W-ONE") {
  const files = workspaceFiles(key, m.sb.home)
  fs.mkdirSync(files.spool, { recursive: true })
  fs.writeFileSync(
    path.join(files.spool, `${id}.json`),
    JSON.stringify({ id, ext: "m4a", sha256: "0".repeat(64), started: null, length: "checked" }) + "\n"
  )
  fs.writeFileSync(path.join(files.spool, `${id}.m4a`), "audio\n")
}

// ── line 12 ────────────────────────────────────────────────────────────────────────────────────────

describe("line 12: the placed helper is never touched, and setting up needs no compiler", { skip: macOnly }, () => {
  test("line 12: setup places the shipped helper with no compiler or signer reachable: its sha256 is the pin, and it says what to compare", async () => {
    const m = bareMac()
    const bin = path.join(m.sb.dir, "no-compiler-bin")
    const marker = path.join(m.sb.dir, "compiler-started")
    for (const name of ["swiftc", "codesign", "lipo", "xcrun", "clang"]) markerProgram(path.join(bin, name), marker)
    const env = { ...m.env, PATH: `${bin}:/usr/bin:/bin` }
    const r = await cli(m, ["setup"], { env, terminal: false, pinned: PIN })
    assert.equal(r.code, 0, r.out + r.err)
    const helper = layout(m.sb.home).helper
    assert.equal(sha256(helper), PIN, "the placed helper is not the pinned one")
    assert.equal(fs.statSync(helper).mode & 0o777, 0o755)
    assert.equal(fs.statSync(layout(m.sb.home).c).mode & 0o777, 0o700)
    assert.ok(!fs.existsSync(marker), "setup started a compiler or a signer")
    assert.ok(!fs.existsSync(`${helper}.part`), "a .part was left")
    assert.ok(r.out.split("\n").includes(`sha256 ${PIN}`), r.out)
    assert.match(r.out, /compare it with the sha256 in the package's README at its release tag/)
    assert.ok(r.out.includes(helper), "setup does not print the helper's path")
    assert.doesNotMatch(r.out, /automatic intake: on/)
  })

  test("line 12: setup again, the step, auto on, a tick, auto off and setup leave the placed helper byte for byte as it was", async () => {
    const m = mac(SETTLED, { shipped: true })
    const helper = layout(m.sb.home).helper
    const before = identity(helper)
    const steps: [string, () => Promise<Said | { code: number }>][] = [
      ["setup", () => cli(m, ["setup"], { terminal: false })],
      ["the step's dry run", () => cli(m, ["--dry-run"])],
      ["the step", () => cli(m, [])],
      ["auto on", () => cli(m, ["auto", "on"], { words: ["ON"] })],
      [
        "a tick",
        async () => ({ code: (await tickOf(m, { storeMtime: () => Math.random() })).outcome === "ok" ? 0 : 1 }),
      ],
      ["auto off", () => cli(m, ["auto", "off"])],
      ["setup once more", () => cli(m, ["setup"], { terminal: false })],
    ]
    for (const [what, act] of steps) {
      const r = await act()
      assert.equal(r.code, 0, `${what}: ${JSON.stringify(r)}`)
      assert.deepEqual(identity(helper), before, `${what} touched the placed helper`)
    }
  })

  test("line 12: a placed helper that differs from the pin is never replaced: setup says so and exits 4; setup --replace-helper is not in 0.4.0", async () => {
    const m = bareMac()
    const helper = layout(m.sb.home).helper
    fs.mkdirSync(path.dirname(helper), { recursive: true })
    fs.writeFileSync(helper, "another program\n", { mode: 0o755 })
    const before = identity(helper)
    const r = await cli(m, ["setup"], { terminal: false, pinned: PIN })
    assert.equal(r.code, 4, r.out + r.err)
    assert.match(r.out, /is not the helper this package pins/)
    assert.deepEqual(identity(helper), before)
    const rep = await cli(m, ["setup", "--replace-helper"], { pinned: PIN })
    assert.equal(rep.code, 2)
    assert.match(rep.err, /not in 0\.4\.0/)
    assert.deepEqual(identity(helper), before)
  })

  test("line 12: npm install of the packed package again, dt compile and dt doctor leave the placed helper as it was", () => {
    const m = mac(SETTLED, { shipped: true })
    const helper = layout(m.sb.home).helper
    const before = identity(helper)
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    for (const args of [["compile"], ["doctor"]]) {
      const r = dt(root, args, m.env)
      assert.ok(r.status === 0 || args[0] === "doctor", `dt ${args.join(" ")}: ${r.stdout}\n${r.stderr}`)
      assert.deepEqual(identity(helper), before, `dt ${args.join(" ")} touched the placed helper`)
    }
    installPacked(root, [...closure("connectors-macos")])
    const again = dt(root, ["compile"], m.env)
    assert.equal(again.status, 0, `${again.stdout}\n${again.stderr}`)
    assert.deepEqual(identity(helper), before, "installing the package again touched the placed helper")
  })
})

// ── line 13 ────────────────────────────────────────────────────────────────────────────────────────

describe("line 13: from 0.2.0", { skip: macOnly }, () => {
  test("line 13: the old helper, list and note at their defaults and where the settings point (process and .env): named with their setting, RETIRE only after a read and after the 0.2.0 warning, deleted only after the word; FORGET after the first run; no id of the old lists copied again", async () => {
    const m = bareMac()
    const h = m.sb.home
    const marker = path.join(m.sb.dir, "old-helper-started")
    // the 0.2.0 helpers: default path, VOICE_MEMOS_HELPER_DIR of the process, VOICE_MEMOS_HELPER_DIR of .env
    const procDir = path.join(m.sb.dir, "proc-helper")
    const fileDir = path.join(m.sb.dir, "env-helper")
    const helpers = [
      LEGACY.helper(h),
      path.join(procDir, "voice-memos-helper"),
      path.join(fileDir, "voice-memos-helper"),
    ]
    for (const f of helpers) markerProgram(f, marker)
    // the 0.2.0 lists: default path (M-ONE), VOICE_MEMOS_STATE of the process (M-TWO), of .env (none of ours)
    const procList = path.join(m.sb.dir, "proc-state", "copied.tsv")
    const fileList = path.join(m.sb.dir, "env-state", "copied.tsv")
    const lists = [LEGACY.list(h), procList, fileList]
    for (const f of lists) fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(LEGACY.list(h), "M-ONE\t2026-11-17\t2026 11 17 0930 northwind weekly dana sam.m4a\n")
    fs.writeFileSync(procList, "M-TWO\t2026-11-18\tNew Recording 3.m4a\n")
    fs.writeFileSync(fileList, "Z-ELSE\t2026-11-19\tsomething.m4a\n")
    fs.writeFileSync(LEGACY.note(h), JSON.stringify({ files: ["a title.m4a"] }) + "\n")
    fs.writeFileSync(
      path.join(m.ws, ".env"),
      `VOICE_MEMOS_HELPER_DIR=${fileDir}\nVOICE_MEMOS_STATE="${fileList}"\nINBOX_FOLDERS=${m.sb.inbox}\n`
    )
    const env = { ...m.env, VOICE_MEMOS_HELPER_DIR: procDir, VOICE_MEMOS_STATE: procList }

    // 1. setup before any read: places the new helper, names each old file with its setting, asks no word
    const first = await cli(m, ["setup"], { env, words: ["RETIRE", "FORGET"], pinned: PIN })
    assert.equal(first.code, 0, first.out + first.err)
    assert.equal(sha256(layout(h).helper), PIN)
    for (const [f, from] of [
      [helpers[0], "the default path"],
      [helpers[1], "VOICE_MEMOS_HELPER_DIR (this process)"],
      [helpers[2], "VOICE_MEMOS_HELPER_DIR (the workspace's .env or the user file)"],
    ])
      assert.ok(
        first.out.includes(`an earlier helper (0.1.x or 0.2.0) is at ${f}, found at ${from}`),
        `${from}\n${first.out}`
      )
    for (const [f, from] of [
      [lists[0], "the default path"],
      [lists[1], "VOICE_MEMOS_STATE (this process)"],
      [lists[2], "VOICE_MEMOS_STATE (the workspace's .env or the user file)"],
    ])
      assert.ok(
        first.out.includes(`0.2.0's list of copied memos is at ${f}, found at ${from}`),
        `${from}\n${first.out}`
      )
    assert.match(first.out, /Full Disk Access entry, voice-memos-helper/)
    assert.ok(
      first.out.includes(`add this line to the workspace's .env: VOICE_MEMOS_FOLDER="*"`),
      "the 0.2.0 sentence of 23.4"
    )
    assert.match(first.out, /every workspace on this Mac that has the connector must be on 0\.4\.0 first/)
    assert.match(first.out, /grant the new helper, run \/fetch-voice-memos --dry-run until it exits 0/)
    assert.deepEqual(first.asked, [], "a word was asked before the new helper read the store")
    for (const f of [...helpers, ...lists, LEGACY.note(h)]) assert.ok(fs.existsSync(f), `${f} went before its word`)
    assert.doesNotMatch(fs.readFileSync(path.join(m.ws, ".env"), "utf8"), /VOICE_MEMOS_FOLDER/, "setup edited .env")

    // 2. the first run here: the old lists' ids are taken in, and none of them is copied again, --since included
    const copy = await cli(m, ["copy", "--since", "2000-01-01"], { env, pinned: PIN })
    assert.equal(copy.code, 0, copy.out + copy.err)
    const copied = fs.readFileSync(workspaceFiles(m.key, h).copied, "utf8")
    for (const id of ["M-ONE", "M-TWO", "Z-ELSE"])
      assert.match(copied, new RegExp(`^${id}\\t`, "m"), `${id} not seeded`)
    assert.doesNotMatch(copied, /northwind|New Recording|something\.m4a/, "a file name of the old list was kept")
    assert.ok(
      !landed(m.sb).some(n => /northwind weekly|New Recording 3/.test(n)),
      "a memo 0.2.0 copied was copied again"
    )

    // 3. setup again, no terminal: the words are a person's, nothing is deleted
    const quiet = await cli(m, ["setup"], { env, terminal: false, pinned: PIN })
    assert.equal(quiet.code, 0)
    assert.match(quiet.out, /RETIRE is a word typed in a terminal of your own/)
    for (const f of [...helpers, ...lists, LEGACY.note(h)]) assert.ok(fs.existsSync(f))

    // 4. setup again in a terminal, a wrong word: nothing deleted; then RETIRE and FORGET
    const wrong = await cli(m, ["setup"], { env, words: ["retire", "forget"], pinned: PIN })
    assert.equal(wrong.code, 0)
    assert.equal(wrong.asked.length, 2, JSON.stringify(wrong.asked))
    for (const f of [...helpers, ...lists, LEGACY.note(h)]) assert.ok(fs.existsSync(f))
    const right = await cli(m, ["setup"], { env, words: ["RETIRE", "FORGET"], pinned: PIN })
    assert.equal(right.code, 0, right.out + right.err)
    const retireAsk = right.asked.find(a => /RETIRE/.test(a.prompt))
    assert.ok(retireAsk, "RETIRE was not asked after the read")
    assert.match(
      retireAsk.before,
      /every workspace on this Mac that has the connector must be on 0\.4\.0 first/,
      "RETIRE was asked before the 0.2.0 warning"
    )
    for (const f of helpers) assert.ok(!fs.existsSync(f), `${f} was not retired`)
    for (const f of [...lists, LEGACY.note(h)]) assert.ok(!fs.existsSync(f), `${f} was not forgotten`)
    assert.ok(!fs.existsSync(path.dirname(LEGACY.helper(h))), "the old helper's empty folder stayed")
    assert.equal(sha256(layout(h).helper), PIN, "retiring touched the new helper")
    assert.ok(!fs.existsSync(marker), "an old helper was started")
  })

  test("line 13: a line of 0.2.0's list that cannot be read is counted in the first run's output, never shown", async () => {
    const m = bareMac()
    const h = m.sb.home
    fs.mkdirSync(path.dirname(LEGACY.list(h)), { recursive: true })
    fs.writeFileSync(
      LEGACY.list(h),
      "M-ONE\t2026-11-17\tone.m4a\nM-TWO\t2026-11-18\ttwo\twith a tab.m4a\nM-THREE\t2026-11-19\tthree.m4a\nM-ONLY-ID\n\n"
    )
    await cli(m, ["setup"], { terminal: false, pinned: PIN })
    const copy = await cli(m, ["copy"], { pinned: PIN })
    assert.equal(copy.code, 0, copy.out + copy.err)
    const copied = fs.readFileSync(workspaceFiles(m.key, h).copied, "utf8")
    for (const id of ["M-ONE", "M-TWO", "M-THREE"]) assert.match(copied, new RegExp(`^${id}\\t`, "m"))
    assert.doesNotMatch(copied, /M-ONLY-ID/)
    const said = copy.out + copy.err
    assert.match(said, /^voice memos: 1 line of 0\.2\.0's list could not be read and was not carried over/m, said)
    assert.doesNotMatch(said, /M-ONLY-ID|one\.m4a|with a tab/, "a line of the old list was shown")
  })

  test("line 13: settings that lead through a link: each is named with where it leads; a list reached through a link is offered for FORGET and deleted with its link; a helper path that is itself a link is named and left alone", async () => {
    const m = bareMac()
    const h = m.sb.home
    const d = m.sb.dir
    const marker = path.join(d, "old-helper-started")
    // VOICE_MEMOS_HELPER_DIR through a link, in the process and in .env
    const oldP = path.join(d, "old-proc")
    const oldE = path.join(d, "old-env")
    markerProgram(path.join(oldP, "voice-memos-helper"), marker)
    markerProgram(path.join(oldE, "voice-memos-helper"), marker)
    const linkP = path.join(d, "link-proc")
    const linkE = path.join(d, "link-env")
    fs.symlinkSync(oldP, linkP)
    fs.symlinkSync(oldE, linkE)
    // a decoy: the default helper path is a link to a file that is not the helper
    const decoy = path.join(d, "decoy")
    fs.writeFileSync(decoy, "not the helper\n")
    fs.mkdirSync(path.dirname(LEGACY.helper(h)), { recursive: true })
    fs.symlinkSync(decoy, LEGACY.helper(h))
    // VOICE_MEMOS_STATE as a link to the list (process), and as a link to another list (.env)
    const realP = path.join(d, "real-proc", "copied.tsv")
    const realE = path.join(d, "real-env", "copied.tsv")
    for (const [f, line] of [
      [realP, "L-ONE\t2026-11-17\tone.m4a\n"],
      [realE, "L-TWO\t2026-11-18\ttwo.m4a\n"],
    ]) {
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, line)
    }
    const listP = path.join(d, "state-proc.tsv")
    const listE = path.join(d, "state-env.tsv")
    fs.symlinkSync(realP, listP)
    fs.symlinkSync(realE, listE)
    fs.writeFileSync(path.join(m.ws, ".env"), `VOICE_MEMOS_HELPER_DIR=${linkE}\nVOICE_MEMOS_STATE=${listE}\n`)
    const env = { ...m.env, VOICE_MEMOS_HELPER_DIR: linkP, VOICE_MEMOS_STATE: listP }
    const real = (f: string) => fs.realpathSync(f)

    const first = await cli(m, ["setup"], { env, terminal: false, pinned: PIN })
    assert.equal(first.code, 0, first.out + first.err)
    for (const [at, to, from] of [
      [
        path.join(linkP, "voice-memos-helper"),
        real(path.join(oldP, "voice-memos-helper")),
        "VOICE_MEMOS_HELPER_DIR (this process)",
      ],
      [
        path.join(linkE, "voice-memos-helper"),
        real(path.join(oldE, "voice-memos-helper")),
        "VOICE_MEMOS_HELPER_DIR (the workspace's .env or the user file)",
      ],
    ])
      assert.ok(
        first.out.includes(
          `an earlier helper (0.1.x or 0.2.0) is at ${at} (through a link, at ${to}), found at ${from}`
        ),
        `${from}\n${first.out}`
      )
    for (const [at, to, from] of [
      [listP, real(realP), "VOICE_MEMOS_STATE (this process)"],
      [listE, real(realE), "VOICE_MEMOS_STATE (the workspace's .env or the user file)"],
    ])
      assert.ok(
        first.out.includes(`0.2.0's list of copied memos is at ${at} (through a link, at ${to}), found at ${from}`),
        `${from}\n${first.out}`
      )
    assert.ok(
      first.out.includes(
        `${LEGACY.helper(h)} is a link (to ${real(decoy)}), found at the default path: it is not an earlier helper's file and is left as it is`
      ),
      first.out
    )

    // the first run takes both lists' ids in; then RETIRE and FORGET
    await cli(m, ["--dry-run"], { env, pinned: PIN })
    const copy = await cli(m, ["copy"], { env, pinned: PIN })
    assert.equal(copy.code, 0, copy.out + copy.err)
    const copied = fs.readFileSync(workspaceFiles(m.key, h).copied, "utf8")
    for (const id of ["L-ONE", "L-TWO"]) assert.match(copied, new RegExp(`^${id}\\t`, "m"), `${id} not seeded`)
    const right = await cli(m, ["setup"], { env, words: ["RETIRE", "FORGET"], pinned: PIN })
    assert.equal(right.code, 0, right.out + right.err)
    assert.ok(
      right.asked.some(a => /FORGET/.test(a.prompt)),
      `FORGET was not asked\n${right.out}`
    )
    for (const f of [path.join(oldP, "voice-memos-helper"), path.join(oldE, "voice-memos-helper")])
      assert.ok(!fs.existsSync(f), `${f} was not retired`)
    for (const f of [realP, realE, listP, listE]) assert.ok(!fs.existsSync(f) && !isLink(f), `${f} was not forgotten`)
    assert.ok(isLink(LEGACY.helper(h)), "the decoy link was removed")
    assert.equal(fs.readFileSync(decoy, "utf8"), "not the helper\n", "the decoy file was touched")
    assert.ok(!fs.existsSync(marker), "an old helper was started")
  })

  test("line 13: setup --retire-now asks RETIRE before a read; with VOICE_MEMOS_FOLDER set, the 0.2.0 folder sentence is not said", async () => {
    const m = bareMac()
    markerProgram(LEGACY.helper(m.sb.home), path.join(m.sb.dir, "old-helper-started"))
    fs.writeFileSync(path.join(m.ws, ".env"), `VOICE_MEMOS_FOLDER=Meetings\n`)
    const r = await cli(m, ["setup", "--retire-now"], { words: ["RETIRE"], pinned: PIN })
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(r.asked.some(a => /RETIRE/.test(a.prompt)))
    assert.ok(!fs.existsSync(LEGACY.helper(m.sb.home)))
    assert.doesNotMatch(r.out, /VOICE_MEMOS_FOLDER="\*"/)
  })
})

// ── line 15 ────────────────────────────────────────────────────────────────────────────────────────

describe("line 15: uninstall", { skip: macOnly }, () => {
  test("line 15: refuses while copies wait (naming /process-new-meetings), with no terminal, and on a wrong word; --discard-spool with UNINSTALL and DISCARD removes them", async () => {
    const m = mac(SETTLED, { shipped: true })
    const r0 = await cli(m, ["--dry-run"])
    assert.equal(r0.code, 0, r0.out + r0.err)
    waitingCopy(m, m.key)
    const files = workspaceFiles(m.key, m.sb.home)
    const snapshot = () => census(m.sb.home)
    const before = snapshot()
    const waiting = await cli(m, ["uninstall"], { words: ["UNINSTALL"] })
    assert.equal(waiting.code, 3, waiting.out + waiting.err)
    assert.match(waiting.err, /copies wait to be filed: 1 in this workspace; run \/process-new-meetings on this Mac/)
    assert.deepEqual(waiting.asked, [])
    assert.deepEqual(snapshot(), before)
    const noTerminal = await cli(m, ["uninstall", "--discard-spool"], { terminal: false })
    assert.equal(noTerminal.code, 1)
    assert.match(noTerminal.err, /a person's act/)
    assert.deepEqual(snapshot(), before)
    const wrong = await cli(m, ["uninstall", "--discard-spool"], { words: ["uninstall"] })
    assert.equal(wrong.code, 1)
    assert.deepEqual(snapshot(), before)
    const noDiscard = await cli(m, ["uninstall", "--discard-spool"], { words: ["UNINSTALL", "no"] })
    assert.equal(noDiscard.code, 1)
    assert.deepEqual(snapshot(), before)
    const done = await cli(m, ["uninstall", "--discard-spool"], { words: ["UNINSTALL", "DISCARD"] })
    assert.equal(done.code, 0, done.out + done.err)
    assert.ok(!fs.existsSync(files.spool))
    assert.ok(!fs.existsSync(C(m.sb.home)), "the last workspace's uninstall left C")
    assert.match(done.out, /Remove the Full Disk Access entry dt-voice-memos-helper/)
    assert.match(done.out, /the grant lasts until you remove it/)
    // test-stage finding: no engine has `dt uninstall`; the last line names what the engine does offer
    assert.doesNotMatch(done.out, /dt uninstall/)
    assert.match(
      done.out,
      /the last step, in the workspace: npm uninstall @dreamteamer\/connectors-macos, then dt compile \(the engine has no verb that removes a module\)/
    )
  })

  test("line 15: the census of the home after setup, a read, auto on, a tick, the step, auto off and uninstall equals the one before setup; no agent is left in launchd", async () => {
    const m = bareMac()
    fs.rmSync(C(m.sb.home), { recursive: true, force: true }) // a Mac that never ran 0.4.0: no machine-id either
    fs.mkdirSync(launchAgents(m.sb.home), { recursive: true }) // there on every Mac
    fs.writeFileSync(path.join(m.ws, ".env"), `INBOX_FOLDERS=${m.sb.inbox}\n`)
    const before = census(m.sb.home)
    const pinned = PIN
    const acts: [string, () => Promise<{ code: number }>][] = [
      ["setup", () => cli(m, ["setup"], { terminal: false, pinned })],
      ["the first read", () => cli(m, ["--dry-run"], { pinned })],
      ["auto on", () => cli(m, ["auto", "on"], { words: ["ON"], pinned })],
      [
        "a tick",
        async () => ({ code: (await tickOf(m, { storeMtime: () => Math.random() })).outcome === "ok" ? 0 : 1 }),
      ],
      ["the step", () => cli(m, ["--since", "2000-01-01"], { pinned })],
      ["auto off", () => cli(m, ["auto", "off"], { pinned })],
      ["uninstall", () => cli(m, ["uninstall"], { words: ["UNINSTALL"], pinned })],
    ]
    for (const [what, act] of acts) {
      const r = await act()
      assert.equal(r.code, 0, `${what}: ${JSON.stringify(r)}`)
    }
    assert.ok(landed(m.sb).length > 0, "the cycle copied nothing: it proves too little")
    assert.deepEqual(census(m.sb.home), before, "a file of the package is left under the home")
    const ctlCalls = agentCalls(m)
    assert.ok(
      ctlCalls.some(c => c[0] === "bootstrap"),
      "auto on loaded no agent"
    )
    assert.ok(
      ctlCalls.some(c => c[0] === "bootout"),
      "nothing booted the agent out"
    )
    const loaded = fs.readFileSync(path.join(m.sb.dir, "launchctl.loaded"), "utf8").trim()
    assert.equal(loaded, "", "a job of the package is still loaded")
  })
})

// ── line 22 ────────────────────────────────────────────────────────────────────────────────────────

describe("line 22: two workspaces on one Mac", { skip: macOnly }, () => {
  test("line 22: uninstall in the first leaves the second's spool, list, agent and the helper as they were, and names it; --this-mac refuses while its copies wait", async () => {
    const m = mac(SETTLED, { shipped: true })
    // the first workspace reads Personal; the second holds Meetings, its agent on, a copy in its spool
    fs.writeFileSync(path.join(m.ws, ".env"), `VOICE_MEMOS_FOLDER=Personal\nINBOX_FOLDERS=${m.sb.inbox}\n`)
    assert.equal((await cli(m, ["--dry-run"])).code, 0)
    const second = workspaceIn(m.sb, "client-ws")
    fs.writeFileSync(path.join(second, "package.json"), JSON.stringify({ name: "client-ws" }) + "\n")
    fs.writeFileSync(path.join(second, ".env"), `INBOX_FOLDERS=${m.sb.inbox}\n`)
    const key2 = workspaceKey(second)
    const read2 = await cli(m, ["--dry-run"], { cwd: second })
    assert.equal(read2.code, 0, read2.out + read2.err)
    const on2 = await cli(m, ["auto", "on"], { cwd: second, words: ["ON"] })
    assert.equal(on2.code, 0, on2.out + on2.err)
    waitingCopy(m, key2)
    const files2 = workspaceFiles(key2, m.sb.home)
    const helper = layout(m.sb.home).helper
    const keep = [files2.dir, files2.spool, agentPlistFile(key2, m.sb.home), helper]
    const theirs = () => keep.flatMap(p => (fs.statSync(p).isDirectory() ? census(p) : [identity(p).sha256]))
    const before = theirs()

    const mine = await cli(m, ["uninstall"], { words: ["UNINSTALL"] })
    assert.equal(mine.code, 0, mine.out + mine.err)
    assert.ok(!fs.existsSync(workspaceFiles(m.key, m.sb.home).dir), "the first workspace's state stayed")
    assert.deepEqual(theirs(), before, "the second workspace's parts or the helper changed")
    assert.equal(readAuto(key2, m.sb.home)?.on, true)
    assert.match(
      mine.out,
      /other workspaces on this Mac still use the connector \(client-ws\): the helper and its grant stay/
    )
    assert.doesNotMatch(mine.out, /Remove the Full Disk Access/)
    const loaded = fs.readFileSync(path.join(m.sb.dir, "launchctl.loaded"), "utf8")
    assert.match(loaded, new RegExp(key2), "the second workspace's agent was booted out")

    const all = await cli(m, ["uninstall", "--this-mac"], { words: ["UNINSTALL"] })
    assert.equal(all.code, 3, all.out + all.err)
    assert.match(all.err, /1 in client-ws/)
    assert.deepEqual(theirs(), before)
  })
})
