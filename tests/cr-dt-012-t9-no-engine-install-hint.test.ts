// cr-dt-012 t9 no-engine-install-hint (plan 2, Task 9, h10): with no engine reachable — the workspace's
// node_modules/dreamteamer moved aside after compile — each module script that reads an env key through the engine
// exits non-zero with one plain message that names the engine and how to install it (`npm install dreamteamer` in
// the workspace), prints no stack trace and starts nothing. Covers the calendar fetch, the LinkedIn scraper, the
// transcriber, envValue, folderSetting, the Voice Memos step, perspective's inventory and the recordings scan. Everything
// runs in a throwaway workspace and a home of its own under DT_TEST_HOME.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "./helpers/workspace.ts"
import { assertTempHome, tempHome } from "./helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "./helpers/layered.ts"

after(cleanup)

const INSTALL = /npm install dreamteamer/
const STACK = /^\s+at .+(:\d+:\d+\)?|\(node:)/m

describe("cr-dt-012 t9 no-engine-install-hint: a module script with no engine says how to install it", () => {
  assertTempHome()
  const root = layeredWorkspace([
    "recordings",
    "connectors-macos",
    "connectors-google-workspace",
    "connectors-linkedin",
    "perspective",
  ])
  const engine = path.join(root, "node_modules", "dreamteamer")
  fs.renameSync(engine, path.join(root, "node_modules", ".dreamteamer-moved-aside"))
  const base = tempHome("t9-noengine-")
  const home = userHome(["INBOX_FOLDERS=" + path.join(base, "inbox"), "LINKEDIN_USER_AGENT=stand-in"])
  fs.mkdirSync(path.join(home, ".linkedin-mcp"), { recursive: true }) // the profile a login left
  const bin = path.join(base, "bin")
  const started = path.join(base, "started.txt")
  for (const tool of ["uv", "docker", "osascript", "sqlite3", "launchctl"])
    standIn(bin, tool, `#!/bin/sh\necho ${tool} >> "${started}"\nexit 0\n`)
  // connectors-macos 0.4.0's step (cr-modules-020) skips a Mac with no helper placed; a copy of the package's own
  // pinned helper is placed in this home so the step reaches its settings, and is never started
  const placed = path.join(home, "Library", "Application Support", "dreamteamer-connectors-macos", "helper")
  fs.mkdirSync(placed, { recursive: true })
  fs.copyFileSync(
    path.join(root, "node_modules", "@dreamteamer", "connectors-macos", "helper", "dt-voice-memos-helper"),
    path.join(placed, "dt-voice-memos-helper")
  )
  fs.chmodSync(path.join(placed, "dt-voice-memos-helper"), 0o755)
  const pkg = (m: string, ...rest: string[]) => path.join(root, "node_modules", "@dreamteamer", m, "dist", ...rest)
  const skill = (s: string, f: string) => path.join(root, ".dreamteamer", "skills", s, "bin", f)
  const env = spawnEnv(home, {
    PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  })

  const readers: [string, string[], { darwin?: boolean }?][] = [
    ["gcal.mjs rows", [process.execPath, skill("fetching-meetings", "gcal.mjs"), "rows"]],
    [
      "li.mjs get_person_profile",
      [process.execPath, skill("scraping-contacts", "li.mjs"), "get_person_profile", '{"linkedin_username":"x"}'],
    ],
    ["transcribe.js sync", [process.execPath, pkg("recordings", "bin", "transcribe.js"), "sync"]],
    [
      "envValue.js INBOX_FOLDERS",
      [process.execPath, pkg("connectors-macos", "lib", "envValue.js"), "INBOX_FOLDERS", root],
    ],
    ["folderSetting.js", [process.execPath, pkg("connectors-macos", "lib", "folderSetting.js"), root]],
    [
      "voice-memos-step.js --dry-run",
      [process.execPath, pkg("connectors-macos", "bin", "voice-memos-step.js"), "--dry-run"],
      { darwin: true },
    ],
    [
      "inventory.mjs",
      [
        process.execPath,
        skill("running-retrospectives", "inventory.mjs"),
        "--retrospective",
        "perspective/retrospective-sessions/2026-12-06--t9",
        "--no-register",
      ],
    ],
    ["recordings detect.mjs scan", [process.execPath, skill("ingesting-recordings", "detect.mjs"), "scan"]],
  ]

  test("the fixture: no engine is reachable from the workspace", () => {
    assert.ok(!fs.existsSync(engine))
  })

  for (const [label, [cmd, ...args], opts] of readers)
    test(
      `${label}: exits non-zero, names npm install dreamteamer, prints no stack trace and starts nothing`,
      { skip: opts?.darwin && process.platform !== "darwin" && "macOS only" },
      () => {
        fs.rmSync(started, { force: true })
        const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8", timeout: 60_000, env })
        const out = r.stdout + r.stderr
        assert.notEqual(r.status, 0, out)
        assert.match(r.stderr, /dreamteamer engine/, out)
        assert.match(r.stderr, INSTALL, out)
        assert.doesNotMatch(out, STACK, out)
        assert.ok(
          !fs.existsSync(started),
          `a program was started: ${fs.existsSync(started) && fs.readFileSync(started, "utf8")}`
        )
      }
    )
})
