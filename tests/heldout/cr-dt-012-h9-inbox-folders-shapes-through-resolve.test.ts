// HELD-OUT (cr-dt-012, rnd/tests dreamteamer-modules/cr-dt-012-h9-inbox-folders-shapes-through-resolve).
//
// INBOX_FOLDERS holding two folders separated by a comma, two folders on two lines, one folder whose name has a
// space, and '~/Inbox Root' is read by connectors-macos' envValue.js and its Voice Memos inbox reader as the engine
// lists it, in a workspace whose dreamteamer.vars does not declare INBOX_FOLDERS. The inbox reader (0.4.0's; 0.3.0's
// shell tool is gone) files into <first folder>/meeting-recordings in every case (the same first folder recordings' own reader lists first), never
// splits the folder with a space, expands ~ to the home, never reads "no inbox", never asks for a vars entry and
// never writes into a folder named literally '~'. envValue.js exits 0 and prints the layered value byte for byte, as
// dt env lists it (source user). The space case reads the same from the workspace .env as from the user file.
// Written by the test stage from the record's steps and expected; the builder never read it.
// Its Voice Memos half was ported by the builder of cr-modules-020 when connectors-macos 0.4.0 removed 0.3.0's
// shell tool (its rnd/tests record says what changed); the rest is the test author's as written.
//
// A throwaway workspace with recordings and connectors-macos installed, folders and a home of its own under
// DT_TEST_HOME, a stand-in osascript and no helper.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run } from "../helpers/workspace.ts"
import { assertTempHome, tempHome } from "../helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../helpers/layered.ts"
import { voiceMemosReads } from "../helpers/voiceMemosReads.ts"

after(cleanup)

describe("cr-dt-012 h9-inbox-folders-shapes-through-resolve", () => {
  assertTempHome()
  const root = layeredWorkspace(["recordings", "connectors-macos"], { env: "", dropVars: ["INBOX_FOLDERS"] })
  const pkgOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m)
  const envValueJs = path.join(pkgOf("connectors-macos"), "dist", "lib", "envValue.js")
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

  // connectors-macos 0.4.0 files only what its frozen helper copied (cr-modules-020), so its inbox reader, the one
  // the step files through, is asked which folder it files into, where 0.3.0's shell tool copied from a test store
  const voiceMemosInbox = (home: string) =>
    voiceMemosReads(pkgOf("connectors-macos"), root, spawnEnv(home, { PATH, ...TMP })).inbox

  for (const c of CASES) {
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

      test("the Voice Memos inbox reader files into <first folder>/meeting-recordings", () => {
        const inbox = voiceMemosInbox(home)
        assert.equal(inbox, c.dest(home), "not the first folder, or ~ not expanded")
        assert.ok(!fs.existsSync(path.join(root, "~")), "a folder named literally '~' was made in the workspace")
        assert.ok(!fs.existsSync(path.join(base, "~")), "a folder named literally '~' was made")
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
    test("envValue.js and the Voice Memos inbox reader read the same as from the user file", () => {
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
        assert.equal(voiceMemosInbox(home), spaced, "the inbox reader did not read the workspace .env's folder")
      } finally {
        fs.writeFileSync(envFile, "")
      }
    })
  })
})
