// HELD-OUT (cr-dt-012, rnd/tests dreamteamer-modules/cr-dt-012-h9-inbox-folders-shapes-through-resolve).
//
// INBOX_FOLDERS holding two folders separated by a comma, two folders on two lines, one folder whose name has a
// space, and '~/Inbox Root' is read by dt-voice-memos through connectors-macos' envValue.js as the engine lists it,
// in a workspace whose dreamteamer.vars does not declare INBOX_FOLDERS. dt-voice-memos copies into
// <first folder>/meeting-recordings in every case (the same first folder recordings' own reader lists first), never
// splits the folder with a space, expands ~ to the home, never reads "no inbox", never asks for a vars entry and
// never writes into a folder named literally '~'. envValue.js exits 0 and prints the layered value byte for byte, as
// dt env lists it (source user). The space case reads the same from the workspace .env as from the user file.
// Written by the test stage from the record's steps and expected; the builder never read it.
//
// A throwaway workspace with recordings and connectors-macos installed, folders and a home of its own under
// DT_TEST_HOME, a synthetic Voice Memos store, a stand-in osascript and no helper.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run } from "../helpers/workspace.ts"
import { assertTempHome, tempHome } from "../helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../helpers/layered.ts"
import { fixtureStore } from "../../modules/connectors-macos/test/helpers.ts"

after(cleanup)

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const darwinOnly = { skip: process.platform !== "darwin" && "dt-voice-memos runs on macOS only" }

describe("cr-dt-012 h9-inbox-folders-shapes-through-resolve", () => {
  assertTempHome()
  const root = layeredWorkspace(["recordings", "connectors-macos"], { env: "", dropVars: ["INBOX_FOLDERS"] })
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const envValueJs = path.join(pkgOf("connectors-macos"), "dist", "lib", "envValue.js")
  const tool = path.join(pkgOf("connectors-macos"), "dist", "bin", "dt-voice-memos")
  const detect = path.join(root, ".dreamteamer", "skills", "ingesting-recordings", "bin", "detect.mjs")
  const base = tempHome("h9-")
  const bin = path.join(base, "bin")
  standIn(bin, "osascript", "#!/bin/sh\nexit 0\n")
  const PATH = `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`
  const TMP = process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}

  const first = path.join(base, "first-inbox")
  const second = path.join(base, "second-inbox")
  const spaced = path.join(base, "Shared Inbox")
  for (const d of [first, second, spaced]) fs.mkdirSync(d, { recursive: true })

  /** One case: the user file (or the workspace .env) holding INBOX_FOLDERS as `line`, and the folder dt-voice-memos must copy into. */
  interface Case {
    name: string
    line: string
    value: string
    dest: (home: string) => string
  }
  const CASES: Case[] = [
    {
      name: "two folders separated by a comma",
      line: `INBOX_FOLDERS=${first},${second}`,
      value: `${first},${second}`,
      dest: () => first,
    },
    {
      name: "two folders on two lines",
      line: `INBOX_FOLDERS="${first}\n${second}"`,
      value: `${first}\n${second}`,
      dest: () => first,
    },
    { name: "one folder whose name has a space", line: `INBOX_FOLDERS="${spaced}"`, value: spaced, dest: () => spaced },
    {
      name: "a ~ path",
      line: "INBOX_FOLDERS=~/Inbox Root",
      value: "~/Inbox Root",
      dest: home => path.join(home, "Inbox Root"),
    },
  ]

  test("the fixture: dreamteamer.vars does not list INBOX_FOLDERS, and the workspace .env does not hold it", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
    assert.ok(!(pkg.dreamteamer.vars ?? []).includes("INBOX_FOLDERS"))
    assert.doesNotMatch(fs.readFileSync(path.join(root, ".env"), "utf8"), /INBOX_FOLDERS/)
  })

  const voiceMemos = (home: string, label: string) => {
    const store = path.join(base, `store-${label}`)
    fixtureStore(store)
    return spawnSync(tool, [], {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home, {
        PATH,
        ...TMP,
        VOICE_MEMOS_STORE: store,
        VOICE_MEMOS_STATE: path.join(base, `state-${label}`, "copied.tsv"),
        VOICE_MEMOS_HELPER_DIR: path.join(base, "no-helper"),
      }),
    })
  }

  for (const [i, c] of CASES.entries()) {
    describe(c.name, () => {
      const home = userHome([c.line])
      if (c.name === "a ~ path") fs.mkdirSync(path.join(home, "Inbox Root"), { recursive: true })

      test("dt env lists INBOX_FOLDERS from the user file", () => {
        const r = run(root, ["env", "--json"], spawnEnv(home))
        assert.equal(r.status, 0, r.stdout + r.stderr)
        const row = JSON.parse(r.stdout).rows.find((x: { key: string }) => x.key === "INBOX_FOLDERS")
        assert.ok(row, "dt env --json lists INBOX_FOLDERS")
        assert.equal(row.source, "user", JSON.stringify(row))
      })

      test("envValue.js exits 0 and prints the layered value byte for byte", () => {
        const r = spawnSync(process.execPath, [envValueJs, "INBOX_FOLDERS", root], {
          cwd: root,
          encoding: "utf8",
          env: spawnEnv(home),
        })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(r.stdout, `${c.value}\n`)
      })

      test("dt-voice-memos copies into <first folder>/meeting-recordings", darwinOnly, () => {
        const r = voiceMemos(home, `case${i}`)
        const out = r.stdout + r.stderr
        assert.equal(r.status, 0, out)
        assert.doesNotMatch(out, /no inbox/)
        assert.doesNotMatch(out, /dreamteamer\.vars|declare it/)
        const dest = path.join(c.dest(home), "meeting-recordings")
        assert.match(r.stdout, new RegExp(`into ${esc(dest)}$`, "m"), out)
        assert.ok(fs.existsSync(dest) && fs.readdirSync(dest).length >= 1, `nothing was copied into ${dest}:\n${out}`)
        assert.ok(!fs.existsSync(path.join(root, "~")), "a folder named literally '~' was made in the workspace")
        assert.ok(!fs.existsSync(path.join(base, "~")), "a folder named literally '~' was made")
        if (c.name === "one folder whose name has a space")
          assert.ok(!fs.existsSync(path.join(base, "Shared")), "the folder with a space was split")
        if (c.name.startsWith("two folders"))
          assert.ok(!fs.existsSync(path.join(second, "meeting-recordings")), "the second folder was copied into")
        fs.rmSync(dest, { recursive: true, force: true })
      })

      if (c.name !== "a ~ path")
        test("recordings' own reader lists the same first folder first", () => {
          const r = spawnSync(process.execPath, [detect, "scan"], {
            cwd: root,
            encoding: "utf8",
            env: spawnEnv(home, { PATH }),
          })
          assert.equal(r.status, 0, r.stderr + r.stdout)
          const roots: string[] = JSON.parse(r.stdout).inbox_roots
          assert.equal(roots[0], path.join(c.dest(home), "meeting-recordings"), JSON.stringify(roots))
        })
    })
  }

  describe("the space case with the value in the workspace .env instead of the user file", () => {
    const home = userHome(null)
    test("envValue.js and dt-voice-memos read the same as from the user file", () => {
      const envFile = path.join(root, ".env")
      fs.writeFileSync(envFile, `INBOX_FOLDERS="${spaced}"\n`)
      try {
        const listed = run(root, ["env", "--json"], spawnEnv(home))
        assert.equal(listed.status, 0, listed.stderr)
        const row = JSON.parse(listed.stdout).rows.find((x: { key: string }) => x.key === "INBOX_FOLDERS")
        assert.equal(row?.source, "workspace", JSON.stringify(row))
        const v = spawnSync(process.execPath, [envValueJs, "INBOX_FOLDERS", root], {
          cwd: root,
          encoding: "utf8",
          env: spawnEnv(home),
        })
        assert.equal(v.status, 0, v.stderr)
        assert.equal(v.stdout, `${spaced}\n`)
        if (process.platform !== "darwin") return
        const r = voiceMemos(home, "dotenv")
        assert.equal(r.status, 0, r.stdout + r.stderr)
        const dest = path.join(spaced, "meeting-recordings")
        assert.match(r.stdout, new RegExp(`into ${esc(dest)}$`, "m"))
        assert.ok(fs.readdirSync(dest).length >= 1)
        assert.ok(!fs.existsSync(path.join(base, "Shared")), "the folder with a space was split")
      } finally {
        fs.writeFileSync(envFile, "")
      }
    })
  })
})
