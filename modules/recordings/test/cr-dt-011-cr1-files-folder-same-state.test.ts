// cr-dt-011 code review round 1, finding files-folder-rows-differ-on-a-missing-folder: FILES_FOLDER, which the
// files module's own unit still checks, shows on files' row and on recordings' archive-folder row, and the two
// read the same state (design, clarification 2), including a FILES_FOLDER set to a folder that is not there:
// both blocked, where the engine's path probe alone would read missing. No row prints the value.
//
// A throwaway workspace and HOME under the system temp folder; nothing is set up, nothing is fetched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, items, doctorRows, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

describe("cr-dt-011 cr1 files-folder: files' row and recordings' row read the same state", () => {
  const p = pipeline(["recordings", "files"], { path: `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin` })
  const envFile = path.join(p.root, ".env")
  const withFolder = (value: string | null) => {
    const kept = fs
      .readFileSync(envFile, "utf8")
      .split("\n")
      .filter(l => l && !l.startsWith("FILES_FOLDER="))
    fs.writeFileSync(envFile, [...kept, ...(value === null ? [] : [`FILES_FOLDER=${value}`])].join("\n") + "\n")
  }
  const rows = (value: string | null) => {
    const { rows, out } = doctorRows(p)
    const files = rows.find(r => r.unit === "files" && r.title === "FILES_FOLDER")
    const recordings = rows.find(r => r.unit === "recordings" && r.title === "Recordings archive folder")
    assert.ok(files && recordings, `both rows are shown:\n${out}`)
    if (value) assert.ok(!out.includes(value), `the value is printed:\n${out}`)
    return { marks: [files.mark, recordings.mark], item: items(p).get("recordings/files-folder"), out }
  }

  test("cr-dt-011 cr1 files-folder: set to a folder that is not there, both rows read blocked", () => {
    const gone = path.join(p.home, "no-such-drive", "archive")
    withFolder(gone)
    const r = rows(gone)
    assert.deepEqual(r.marks, ["✖", "✖"], r.out)
    assert.equal(r.item?.state, "blocked")
    assert.ok(!JSON.stringify(r.item).includes(gone), "dt list --json carries the value")
  })

  test("cr-dt-011 cr1 files-folder: an existing folder reads ok on both, and unset reads missing on both", () => {
    const there = path.join(p.home, "drive")
    fs.mkdirSync(there, { recursive: true })
    withFolder(there)
    assert.deepEqual(rows(there).marks, ["✔", "✔"])
    withFolder(null)
    const unset = rows(null)
    assert.deepEqual(unset.marks, ["⚠", "⚠"], unset.out)
    assert.equal(unset.item?.state, "missing")
  })
})
