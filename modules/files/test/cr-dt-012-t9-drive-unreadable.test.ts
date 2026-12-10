// cr-dt-012 t9 drive-unreadable (plan 2, Task 9, h11): a drive whose folder exists but cannot be read (chmod 000)
// is not "never synced". The doctor's row names the drive and FILES_FOLDER, says the folder cannot be read and never
// prints the folder; `dt files status`, whose job is to list where each drive is, names the folder and says the same.
// A fix line that says where to set a key names the file that holds it — here the user file — never .env by
// default. The keys are held in the user file; everything runs in a throwaway workspace.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup, run } from "../../../tests/helpers/workspace.ts"
import { tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv } from "../../../tests/helpers/layered.ts"

after(cleanup)

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

test(
  "cr-dt-012 t9 drive-unreadable: the doctor says an unreadable drive's folder cannot be read, by its key",
  { skip: (process.getuid?.() === 0 || process.platform === "win32") && "chmod 000 does not stop root or Windows" },
  () => {
    const root = layeredWorkspace(["files"])
    const base = tempHome("t9-drives-")
    const files = path.join(base, "locked-files")
    const inbox = path.join(base, "unmounted-inbox")
    fs.mkdirSync(files, { recursive: true })
    const home = userHome([`FILES_FOLDER=${files}`, `INBOX_FOLDERS=${inbox}`])
    const env = spawnEnv(home)
    for (const args of [
      ["add", "file-drives", "Shared drive", "--path", "${env:FILES_FOLDER}"],
      ["add", "file-drives", "Inbox drive", "--path", "${env:INBOX_FOLDERS}", "--index", "0"],
    ]) {
      const r = run(root, args, env)
      assert.equal(r.status, 0, r.stdout + r.stderr)
    }
    fs.chmodSync(files, 0o000)
    try {
      const doctor = run(root, ["doctor", "--json"], env)
      const rows: { label: string; state: string; detail?: string; fix?: string }[] = []
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk)
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>
          if (typeof o.label === "string" && /^drive /.test(o.label)) rows.push(o as never)
          else Object.values(o).forEach(walk)
        }
      }
      walk(JSON.parse(doctor.stdout))
      const shared = rows.find(r => r.label === "drive shared-drive")
      assert.ok(shared, doctor.stdout)
      assert.equal(shared.state, "bad", JSON.stringify(shared))
      assert.match(shared.detail ?? "", /drive shared-drive: the folder FILES_FOLDER names cannot be read/)
      assert.doesNotMatch(shared.detail ?? "", /never synced/)
      assert.doesNotMatch(shared.fix ?? "", /\.env/, JSON.stringify(shared))
      assert.match(shared.fix ?? "", /the user file/, JSON.stringify(shared))

      const missing = rows.find(r => r.label === "drive inbox-drive")
      assert.ok(missing, doctor.stdout)
      assert.match(missing.detail ?? "", /INBOX_FOLDERS names does not exist/)
      assert.doesNotMatch(missing.fix ?? "", /\.env/, JSON.stringify(missing))
      assert.match(missing.fix ?? "", /INBOX_FOLDERS in the user file/, JSON.stringify(missing))

      const text = run(root, ["doctor"], env)
      const out = text.stdout + text.stderr
      assert.match(out, /FILES_FOLDER names cannot be read/, out)
      assert.ok(!out.includes(files) && !out.includes(inbox), `doctor printed a drive's folder:\n${out}`)
      assert.ok(!doctor.stdout.includes(files), "doctor --json printed a drive's folder")

      const status = run(root, ["files", "status"], env)
      assert.equal(status.status, 0, status.stderr)
      assert.match(status.stdout, new RegExp(`shared-drive \\(Shared drive\\) — ${esc(files)} cannot be read`))
      const json = JSON.parse(run(root, ["files", "status", "--json"], env).stdout)
      const row = json.drives.find((d: { id: string }) => d.id === "shared-drive")
      assert.equal(row.exists, true)
      assert.equal(row.readable, false)
    } finally {
      fs.chmodSync(files, 0o755)
    }
  }
)
