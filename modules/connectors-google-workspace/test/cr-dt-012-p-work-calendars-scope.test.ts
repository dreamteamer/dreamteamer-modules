// cr-dt-012 p-work-calendars-scope: with connectors-google-workspace installed and no WORK_CALENDARS in any layer,
// WORK_CALENDARS is a rows key of scope workspace. `dt env set WORK_CALENDARS` exits 2 naming `add`; `dt env add
// WORK_CALENDARS`, in a terminal, names "this workspace's .env" before it asks for the row, and writes there; and
// `dt env --json` shows scope "workspace" and input "rows". The terminal is a pseudo-terminal Python's pty module
// opens (script(1) on macOS needs a terminal of its own on stdin); the row is typed only once the prompt is shown.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup, run, BIN } from "../../../tests/helpers/workspace.ts"
import { layeredWorkspace, userHome, spawnEnv, userFileOf } from "../../../tests/helpers/layered.ts"

after(cleanup)

const ROW = "team@northwind.example | northwind | dana@northwind.example"
const hasPty =
  process.platform !== "win32" && spawnSync("python3", ["-c", "import pty"], { encoding: "utf8" }).status === 0

/** Run argv in a pseudo-terminal; type `row` once the output shows `waitFor`; return everything it printed. */
const PTY = `
import os, pty, select, sys
row, wait, argv = sys.argv[1].encode(), sys.argv[2].encode(), sys.argv[3:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
buf, sent = b"", False
while True:
    r, _, _ = select.select([fd], [], [], 30)
    if not r:
        break
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    buf += chunk
    if not sent and wait in buf:
        os.write(fd, row + b"\\r")
        sent = True
os.waitpid(pid, 0)
sys.stdout.write(buf.decode("utf8", "replace"))
`

test("WORK_CALENDARS is a workspace-scoped rows key: set refuses naming add, add names this workspace's .env first", () => {
  const root = layeredWorkspace(["connectors-google-workspace"])
  const home = userHome(null)
  const env = spawnEnv(home)

  const set = run(root, ["env", "set", "WORK_CALENDARS=" + ROW], env)
  assert.equal(set.status, 2, set.stdout + set.stderr)
  assert.match(set.stderr, /dt env add WORK_CALENDARS/)

  const listed = run(root, ["env", "--json"], env)
  assert.equal(listed.status, 0, listed.stderr)
  const row = JSON.parse(listed.stdout).rows.find((x: { key: string }) => x.key === "WORK_CALENDARS")
  assert.equal(row.scope, "workspace")
  assert.equal(row.input, "rows")
  assert.equal(row.target, "workspace")
  assert.equal(row.state, "missing")

  if (hasPty) {
    // a terminal: the prompt names the file before the row is typed
    const typed = spawnSync("python3", ["-c", PTY, ROW, "→", process.execPath, BIN, "env", "add", "WORK_CALENDARS"], {
      cwd: root,
      encoding: "utf8",
      env,
      timeout: 90_000,
    })
    const out = typed.stdout.replace(/\r/g, "")
    const asked = out.indexOf("→ this workspace's .env")
    assert.ok(asked >= 0, `the prompt does not name this workspace's .env: ${out} ${typed.stderr}`)
    const added = out.indexOf("row added to this workspace's .env")
    assert.ok(added > asked, `the target is named before the row is written: ${out}`)
  } else {
    const added = run(root, ["env", "add", "WORK_CALENDARS", ROW], env)
    assert.equal(added.status, 0, added.stderr)
    assert.match(added.stdout, /this workspace's \.env/)
  }
  assert.match(
    fs.readFileSync(path.join(root, ".env"), "utf8"),
    new RegExp(`^WORK_CALENDARS=.*${ROW.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m")
  )
  assert.ok(!fs.existsSync(userFileOf(home)), "nothing was written to the user file")
})
