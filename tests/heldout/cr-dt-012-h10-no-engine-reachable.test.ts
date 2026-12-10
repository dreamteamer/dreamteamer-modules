// HELD-OUT (cr-dt-012, rnd/tests dreamteamer-modules/cr-dt-012-h10-no-engine-reachable).
//
// A module's bin script run from a workspace where no node_modules/dreamteamer is reachable (moved aside): gcal.mts,
// li.mts, transcribe.ts, folderSetting's entry, envValue.js INBOX_FOLDERS, dt-voice-memos (0.4.0: the step) and perspective's
// inventory.mts each exit non-zero with a message that names the missing engine (and how to install it), never a
// value; none reads a key out of .env (with .env made unreadable the outcome is the same, not a read error), and none
// proceeds with a built-in default: envValue.js's exit is distinguishable from "no layer holds it" (1), and
// dt-voice-memos stops rather than copying with its default VOICE_MEMOS_STORE or VOICE_MEMOS_STATE.
// Written by the test stage from the record's steps and expected; the builder never read it.
// Its Voice Memos half was ported by the builder of cr-modules-020 when connectors-macos 0.4.0 removed 0.3.0's
// shell tool (its rnd/tests record says what changed); the rest is the test author's as written.
//
// A throwaway workspace whose .env holds synthetic values, a home of its own under DT_TEST_HOME whose user file holds
// the same keys with other values, the process environment holding none, stand-ins for uv, docker and osascript.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "../helpers/workspace.ts"
import { assertTempHome, tempHome } from "../helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../helpers/layered.ts"

after(cleanup)

describe("cr-dt-012 h10-no-engine-reachable", () => {
  assertTempHome()
  const base = tempHome("h10-")
  const ws = (k: string) => path.join(base, `dotenv-${k.toLowerCase()}`)
  const usr = (k: string) => path.join(base, `userfile-${k.toLowerCase()}`)
  const DOTENV: Record<string, string> = {
    WORK_CALENDARS: '"team@dotenv.example | dotenv | dana@dotenv.example"',
    LINKEDIN_USER_AGENT: "Mozilla/5.0 (dotenv agent)",
    TRANSCRIPTION_HOME: ws("TRANSCRIPTION_HOME"),
    INBOX_FOLDERS: ws("INBOX_FOLDERS"),
    VOICE_MEMOS_STATE: path.join(ws("VOICE_MEMOS_STATE"), "copied.tsv"),
  }
  const USER: Record<string, string> = {
    WORK_CALENDARS: '"team@userfile.example | userfile | dana@userfile.example"',
    LINKEDIN_USER_AGENT: "Mozilla/5.0 (userfile agent)",
    TRANSCRIPTION_HOME: usr("TRANSCRIPTION_HOME"),
    INBOX_FOLDERS: usr("INBOX_FOLDERS"),
    VOICE_MEMOS_STATE: path.join(usr("VOICE_MEMOS_STATE"), "copied.tsv"),
  }
  for (const k of ["INBOX_FOLDERS"]) {
    fs.mkdirSync(ws(k), { recursive: true })
    fs.mkdirSync(usr(k), { recursive: true })
  }
  const root = layeredWorkspace(
    ["recordings", "connectors-macos", "connectors-google-workspace", "connectors-linkedin", "perspective"],
    {
      env: Object.entries(DOTENV)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(""),
      dropVars: ["INBOX_FOLDERS"],
    }
  )
  const home = userHome(Object.entries(USER).map(([k, v]) => `${k}=${v}`))
  fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true })
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const bin = path.join(base, "bin")
  standIn(bin, "uv", `#!/bin/sh\necho "uv ran" > "${path.join(base, "uv-ran")}"\nexit 0\n`)
  standIn(bin, "docker", `#!/bin/sh\necho "docker ran" > "${path.join(base, "docker-ran")}"\nexit 0\n`)
  standIn(bin, "osascript", "#!/bin/sh\nexit 0\n")
  const PATH = `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`
  const TMP = process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}
  const env = spawnEnv(home, { PATH, ...TMP })

  // the engine moved aside: neither the workspace's node_modules nor anything above the package reaches one
  const engine = path.join(root, "node_modules", "dreamteamer")
  const aside = path.join(root, "node_modules", ".dreamteamer-aside")
  fs.renameSync(engine, aside)
  after(() => {
    if (fs.existsSync(aside) && !fs.existsSync(engine)) fs.renameSync(aside, engine)
  })

  // connectors-macos 0.4.0's step skips a Mac with no helper placed; a copy of the package's own pinned helper is
  // placed in this home so the step reaches its settings. It is never started: the step stops at the engine first.
  const placed = path.join(home, "Library", "Application Support", "dreamteamer-connectors-macos", "helper")
  fs.mkdirSync(placed, { recursive: true })
  fs.copyFileSync(
    path.join(pkgOf("connectors-macos"), "helper", "dt-voice-memos-helper"),
    path.join(placed, "dt-voice-memos-helper")
  )
  fs.chmodSync(path.join(placed, "dt-voice-memos-helper"), 0o755)

  const READERS: { name: string; cmd: string; args: string[] }[] = [
    {
      name: "gcal.mts rows",
      cmd: process.execPath,
      args: [path.join(root, ".dreamteamer", "skills", "fetching-meetings", "bin", "gcal.mjs"), "rows"],
    },
    {
      name: "li.mts get_person_profile",
      cmd: process.execPath,
      args: [
        path.join(root, ".dreamteamer", "skills", "scraping-contacts", "bin", "li.mjs"),
        "get_person_profile",
        '{"linkedin_username":"dana-oren"}',
      ],
    },
    {
      name: "transcribe.ts sync",
      cmd: process.execPath,
      args: [path.join(pkgOf("recordings"), "dist", "bin", "transcribe.js"), "sync"],
    },
    {
      name: "folderSetting's entry",
      cmd: process.execPath,
      args: [path.join(pkgOf("connectors-macos"), "dist", "lib", "folderSetting.js"), root],
    },
    {
      name: "envValue.js INBOX_FOLDERS",
      cmd: process.execPath,
      args: [path.join(pkgOf("connectors-macos"), "dist", "lib", "envValue.js"), "INBOX_FOLDERS", root],
    },
    ...(process.platform === "darwin"
      ? [
          {
            // 0.4.0's copy (cr-modules-020): the step, on a Mac whose helper is placed and pinned (below), so it goes
            // on to read its settings rather than skipping
            name: "dt-voice-memos",
            cmd: process.execPath,
            args: [path.join(pkgOf("connectors-macos"), "dist", "bin", "voice-memos-step.js")],
          },
        ]
      : []),
    {
      name: "perspective's inventory.mts",
      cmd: process.execPath,
      args: [
        path.join(pkgOf("perspective"), "dist", "skills", "running-retrospectives", "bin", "inventory.mjs"),
        "--retrospective",
        "perspective/retrospective-sessions/h10-probe",
        "--dry-run",
        "--no-register",
      ],
    },
  ]

  const runAll = () =>
    Object.fromEntries(
      READERS.map(r => {
        const out = spawnSync(r.cmd, r.args, { cwd: root, encoding: "utf8", timeout: 60_000, env })
        return [r.name, { status: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "", error: out.error }]
      })
    )
  const readable = runAll()
  const envFile = path.join(root, ".env")
  fs.chmodSync(envFile, 0o000)
  let locked: ReturnType<typeof runAll>
  try {
    locked = runAll()
  } finally {
    fs.chmodSync(envFile, 0o644)
  }
  const values = [...Object.values(DOTENV), ...Object.values(USER)].flatMap(v => [v, v.replace(/^"|"$/g, "")])
  const withoutStack = (s: string) =>
    s
      .split("\n")
      .filter(l => !/^\s+at /.test(l))
      .join("\n")

  test("the fixture: no engine is reachable from the workspace", () => {
    assert.ok(!fs.existsSync(engine))
    const r = spawnSync(process.execPath, ["-e", "require.resolve('dreamteamer')"], {
      cwd: root,
      encoding: "utf8",
      env,
    })
    assert.notEqual(r.status, 0, "the workspace still resolves an engine")
  })

  for (const { name } of READERS) {
    describe(name, () => {
      test("exits non-zero with a message that names the missing engine, and prints no value", () => {
        const r = readable[name]
        assert.equal(r.error, undefined, String(r.error))
        assert.notEqual(r.status, 0, `${name} exited 0:\n${r.stdout}${r.stderr}`)
        const out = r.stdout + r.stderr
        assert.match(out, /dreamteamer/, out)
        assert.match(out, /engine|Cannot find (module|package) 'dreamteamer'/, out)
        for (const v of values) assert.ok(!out.includes(v), `${name} printed a value (${v}):\n${out}`)
      })

      test("with .env made unreadable, the outcome is the same, not a read error", () => {
        const a = readable[name]
        const b = locked[name]
        assert.equal(b.status, a.status, `${name}: exit ${a.status} with .env readable, ${b.status} with it unreadable`)
        assert.equal(withoutStack(b.stderr), withoutStack(a.stderr))
        assert.doesNotMatch(b.stdout + b.stderr, /EACCES|permission denied/i)
      })

      test("the message says how to install the engine", () => {
        const out = readable[name].stdout + readable[name].stderr
        assert.match(out, /npm (ci|install|i)\b|dt install|install (the )?(dreamteamer )?engine|reinstall/i, out)
      })
    })
  }

  test("envValue.js's exit is not 'no layer holds it' (1)", () => {
    const r = readable["envValue.js INBOX_FOLDERS"]
    assert.notEqual(r.status, 1)
    assert.equal(r.stdout, "")
  })

  test("nothing proceeded on a default: uv and docker were never started, and nothing was copied or recorded", () => {
    assert.ok(!fs.existsSync(path.join(base, "uv-ran")), "the transcriber started uv")
    assert.ok(!fs.existsSync(path.join(base, "docker-ran")), "the LinkedIn scraper started docker")
    for (const dir of [ws("INBOX_FOLDERS"), usr("INBOX_FOLDERS")])
      assert.ok(!fs.existsSync(path.join(dir, "meeting-recordings")), `a copy went into ${dir}`)
    for (const f of [
      path.join(home, ".local", "state", "dreamteamer", "voice-memos-copied.tsv"),
      DOTENV.VOICE_MEMOS_STATE,
      USER.VOICE_MEMOS_STATE,
    ])
      assert.ok(!fs.existsSync(f), `a copy record was written at ${f}`)
    if (process.platform === "darwin") {
      const vm = readable["dt-voice-memos"]
      assert.match(vm.stderr, /nothing was copied/, vm.stderr)
    }
  })
})
