// cr-dt-012 p-files-doctor-names-drive (line 3, files' row of the output inventory): for a drive whose folder is
// missing, the doctor's detail names the drive's id and the key its path reads — FILES_FOLDER, or INBOX_FOLDERS
// with an index — and never the folder; `dt files status`, whose job is to list where each drive is, still
// names the folder. The keys are held in the user file; everything runs in a throwaway workspace.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv } from "../../../tests/helpers/layered.ts"

after(cleanup)

test("doctor names the drive and its key for a missing folder; dt files status names the folder", () => {
  const root = layeredWorkspace(["files"])
  const base = tempHome("drives-")
  const files = path.join(base, "unmounted-files")
  const inbox = path.join(base, "unmounted-inbox")
  const home = userHome([`FILES_FOLDER=${files}`, `INBOX_FOLDERS=${inbox}`])
  const env = spawnEnv(home)
  for (const args of [
    ["add", "file-drives", "Shared drive", "--path", "${env:FILES_FOLDER}"],
    ["add", "file-drives", "Inbox drive", "--path", "${env:INBOX_FOLDERS}", "--index", "0"],
  ]) {
    const r = run(root, args, env)
    assert.equal(r.status, 0, r.stdout + r.stderr)
  }

  const doctor = run(root, ["doctor"], env)
  const out = doctor.stdout + doctor.stderr
  assert.match(out, /drive shared-drive: the folder FILES_FOLDER names does not exist on this machine/, out)
  assert.match(out, /drive inbox-drive: the folder INBOX_FOLDERS names does not exist on this machine/, out)
  assert.ok(!out.includes(files) && !out.includes(inbox), `doctor printed a drive's folder:\n${out}`)
  const json = run(root, ["doctor", "--json"], env)
  assert.ok(!json.stdout.includes(files) && !json.stdout.includes(inbox), "doctor --json printed a drive's folder")

  const status = run(root, ["files", "status"], env)
  assert.equal(status.status, 0, status.stderr)
  assert.match(
    status.stdout,
    new RegExp(
      `shared-drive \\(Shared drive\\) — ${files.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} does not exist on this machine`
    )
  )
  assert.ok(status.stdout.includes(inbox), status.stdout)
})
