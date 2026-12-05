// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h1-upgrade-keeps-env).
//
// A workspace whose .env already holds TRANSCRIPTION_HOME, FILES_FOLDER and INBOX_FOLDERS, as recordings 0.6.4's
// set-home action wrote them (`KEY=value` lines, synthetic folders outside the workspace), on the new recordings
// and the items engine: the three items read ready, .env is byte-identical after dt status, dt doctor, dt list
// and dt setup recordings --json, the pending actions ask for none of the three keys, and no recordings row
// reports them missing. Written by the test stage from the record's steps and expected; the builder never read it.
//
// Nothing here runs `dt setup` with --allow or --authorize, performs a grant, or fetches a model.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../helpers/workspace.ts"
import {
  pipeline,
  tmp,
  items,
  doctorRows,
  dt,
  standIns,
  cleanupPipeline,
} from "../../modules/recordings/test/pipeline.ts"

after(cleanupPipeline)
after(cleanup)

const KEYS = ["TRANSCRIPTION_HOME", "FILES_FOLDER", "INBOX_FOLDERS"]
const ITEM = {
  TRANSCRIPTION_HOME: "recordings/transcription-home",
  FILES_FOLDER: "recordings/files-folder",
  INBOX_FOLDERS: "recordings/inbox-folders",
}

test("cr-dt-011 hm1-upgrade-keeps-env: keys set by 0.6.4's set-home read ready, ask nothing again, and .env stays byte-identical", () => {
  const p = pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin` })
  const outside = tmp("dtm-hm1-")
  const home = path.join(outside, "transcription")
  const files = path.join(outside, "files")
  const inbox = path.join(outside, "inbox")
  for (const d of [home, files, path.join(files, "meeting-recordings"), inbox]) fs.mkdirSync(d, { recursive: true })
  const envFile = path.join(p.root, ".env")
  const text = `REPOS_FOLDER=${p.root}\nTRANSCRIPTION_HOME=${home}\nFILES_FOLDER=${files}\nINBOX_FOLDERS=${inbox}\n`
  fs.writeFileSync(envFile, text)

  const status = dt(p, ["status"])
  assert.equal(status.status, 0, status.stderr)
  const doc = doctorRows(p)
  const listed = items(p)
  const setup = dt(p, ["setup", "recordings", "--no-input", "--json"])
  assert.equal(setup.status, 0, setup.stderr)

  const problems: string[] = []
  if (fs.readFileSync(envFile, "utf8") !== text) problems.push(".env changed after the reads and the plan")
  for (const k of KEYS) {
    const it = listed.get(ITEM[k])
    if (it?.state !== "ready") problems.push(`${ITEM[k]} reads ${it?.state} (${it?.detail}), not ready`)
  }
  const unit = JSON.parse(setup.stdout).units.find((u: any) => u.id === "recordings")
  assert.ok(unit, setup.stdout)
  for (const a of unit.pending ?? []) {
    if (/^item:(transcription-home|files-folder|inbox-folders)$/.test(a.id))
      problems.push(`pending asks again: ${JSON.stringify(a)}`)
    for (const k of KEYS)
      if (a.env && k in a.env) problems.push(`pending action ${a.id} asks for ${k}: ${JSON.stringify(a)}`)
  }
  for (const r of doc.rows)
    if (
      r.unit === "recordings" &&
      /(Transcription home|archive folder|inbox folders)/i.test(r.title) &&
      /missing|not there|unset/i.test(r.detail)
    )
      problems.push(`doctor reports it missing: ${r.mark} ${r.title}  ${r.detail}`)
  if (/Transcription home missing|archive folder missing|inbox folders missing/i.test(status.stdout))
    problems.push(`dt status counts one missing`)
  assert.deepEqual(problems, [], doc.out)
})
