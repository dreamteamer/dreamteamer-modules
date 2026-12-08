// HELD-OUT (cr-dt-012, rnd/tests dreamteamer-modules/cr-dt-012-h11-drive-unreadable-or-symlink).
//
// Two file-drives records on FILES_FOLDER and INBOX_FOLDERS (held in the user file), each pointing at a synthetic
// folder with a sentinel in its path. The first folder is made chmod 000; the second is a symlink to a real folder,
// then a dangling symlink. dt doctor's drive rows name the drive's id and its key and say what is wrong (unreadable,
// missing) without the path sentinel; no doctor or status detail carries the sentinel; dt files status may show the
// folder; the readable symlinked folder reads as present in both; nothing crashes on the unreadable folder.
// Written by the test stage from the record's steps and expected; the builder never read it.
//
// A throwaway workspace with the files module, a home of its own under DT_TEST_HOME.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup, run } from "../helpers/workspace.ts"
import { assertTempHome, tempHome } from "../helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv } from "../helpers/layered.ts"

after(cleanup)

const SENTINEL = "h11-sentinel-c0ffee"
const CRASH = /^\s+at [^\s]|^(Type|Reference|Range)?Error: |Unhandled|uncaught/im

describe("cr-dt-012 h11-drive-unreadable-or-symlink", () => {
  assertTempHome()
  const root = layeredWorkspace(["files"])
  const base = tempHome("h11-")
  const unreadable = path.join(base, `files-${SENTINEL}`)
  const target = path.join(base, "real-inbox-target")
  const link = path.join(base, `inbox-${SENTINEL}`)
  fs.mkdirSync(unreadable)
  fs.writeFileSync(path.join(unreadable, "note.txt"), "a file the doctor cannot list\n")
  fs.mkdirSync(target)
  fs.writeFileSync(path.join(target, "memo.txt"), "a file behind the link\n")
  fs.symlinkSync(target, link, "dir")
  const home = userHome([`FILES_FOLDER=${unreadable}`, `INBOX_FOLDERS=${link}`])
  const env = spawnEnv(home, { NO_COLOR: "1" })
  for (const args of [
    ["add", "file-drives", "Files drive", "--path", "${env:FILES_FOLDER}"],
    ["add", "file-drives", "Inbox drive", "--path", "${env:INBOX_FOLDERS}", "--index", "0"],
  ]) {
    const r = run(root, args, env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
  }
  fs.chmodSync(unreadable, 0o000)
  after(() => fs.chmodSync(unreadable, 0o755))

  /** dt doctor, dt doctor --json, dt status and dt files status (plain and --json) as the drives stand now. */
  const observe = () => ({
    doctor: run(root, ["doctor"], env),
    doctorJson: run(root, ["doctor", "--json"], env),
    status: run(root, ["status"], env),
    files: run(root, ["files", "status"], env),
    filesJson: run(root, ["files", "status", "--json"], env),
  })
  const text = (r: { stdout: string; stderr: string }) => r.stdout + r.stderr
  /** The doctor's text about one drive: every line naming `drive <id>` (its detail and fix are on the same line). */
  const driveLines = (out: string, id: string) =>
    out
      .split("\n")
      .filter(l => new RegExp(`\\bdrive ${id}\\b`).test(l))
      .join("\n")

  const symlinked = observe()
  fs.rmSync(link)
  fs.symlinkSync(path.join(base, "gone-inbox-target"), link, "dir")
  const dangling = observe()

  for (const [state, o] of [
    ["the second folder a symlink to a real folder", symlinked],
    ["the second folder a dangling symlink", dangling],
  ] as const) {
    describe(state, () => {
      test("nothing crashes on the unreadable folder", () => {
        for (const [name, r] of Object.entries(o)) {
          assert.doesNotMatch(text(r), CRASH, `${name} crashed:\n${text(r)}`)
          assert.ok(r.status !== null, `${name} was killed (timeout)`)
        }
        assert.equal(o.files.status, 0, text(o.files))
        assert.equal(o.filesJson.status, 0, text(o.filesJson))
        const drives = JSON.parse(o.filesJson.stdout).drives
        assert.deepEqual(drives.map((d: { id: string }) => d.id).sort(), ["files-drive", "inbox-drive"])
      })

      test("no doctor or status detail carries the path sentinel", () => {
        for (const name of ["doctor", "doctorJson", "status"] as const)
          assert.ok(!text(o[name]).includes(SENTINEL), `${name} printed a drive's folder:\n${text(o[name])}`)
      })

      test("the doctor's row for the unreadable drive names its id and FILES_FOLDER, and says it cannot be read", () => {
        const rows = driveLines(text(o.doctor), "files-drive")
        assert.ok(rows, `no doctor row names drive files-drive:\n${text(o.doctor)}`)
        assert.match(rows, /FILES_FOLDER/, rows)
        assert.match(
          rows,
          /unreadable|not readable|cannot be read|can't be read|no permission|permission denied/i,
          rows
        )
      })

      if (o === symlinked)
        test("the readable symlinked folder reads as present in the doctor and in dt files status", () => {
          const rows = driveLines(text(o.doctor), "inbox-drive")
          assert.ok(rows, `no doctor row names drive inbox-drive:\n${text(o.doctor)}`)
          assert.doesNotMatch(rows, /does not exist|unreadable|not readable|cannot be read|not there|✖/i, rows)
          const inbox = JSON.parse(o.filesJson.stdout).drives.find((d: { id: string }) => d.id === "inbox-drive")
          assert.equal(inbox.exists, true, JSON.stringify(inbox))
          assert.doesNotMatch(o.files.stdout.split("\n").find(l => l.startsWith("inbox-drive")) ?? "", /does not exist/)
        })
      else
        test("the doctor's row for the dangling symlink names its id and INBOX_FOLDERS, and says it is missing", () => {
          const rows = driveLines(text(o.doctor), "inbox-drive")
          assert.ok(rows, `no doctor row names drive inbox-drive:\n${text(o.doctor)}`)
          assert.match(rows, /INBOX_FOLDERS/, rows)
          assert.match(rows, /does not exist|missing|not there/i, rows)
          const inbox = JSON.parse(o.filesJson.stdout).drives.find((d: { id: string }) => d.id === "inbox-drive")
          assert.equal(inbox.exists, false, JSON.stringify(inbox))
        })
    })
  }
})
