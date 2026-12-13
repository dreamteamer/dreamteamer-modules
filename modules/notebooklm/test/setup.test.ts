// The notebooklm SETUP UNIT, pure: checks and actions against a fake PATH and temp folders. The vendor CLI is a
// fake whose shebang names a fake python, so the CLI's "own environment" is a script this test writes: what it
// prints for the probe and for Playwright's dry run is the whole machine the unit sees. The probe itself also runs
// in a real Python against a fake Playwright, at the end.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { SETUP_UNIT } from "../lib/notebooklmSetup.ts"

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-notebooklm-")))
const script = (file: string, body: string) => fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
const bins = (names: string[]) => {
  const d = tmp()
  for (const n of names) script(path.join(d, n), "exit 0")
  return d
}
const ctx = (root: string, env: NodeJS.ProcessEnv) => ({ root, env, tty: false })

/**
 * A notebooklm CLI installed the way `uv tool install` lays it out (or a plain venv, `uv: false`): a tool folder
 * whose `bin/notebooklm` has a shebang naming its own `bin/python`, reached on PATH through a symlink. The fake
 * python answers the unit's probe from `probe.json` and Playwright's dry run from `dryrun.txt`, and logs every call
 * but the probe. `uvReceipt` lays a uv tool out outside any `uv/tools` folder (a custom UV_TOOL_DIR), known only by its
 * `uv-receipt.toml`; `partial` leaves the Chromium folder without Playwright's INSTALLATION_COMPLETE marker; `shebang`
 * replaces the CLI's first lines. The `python3` on PATH is a DECOY — another environment, which logs `decoy …` and
 * claims a Playwright and a finished Chromium — unless `pathPython: "cli"` makes it the CLI's own (an
 * `#!/usr/bin/env python3` CLI). `fail` makes one install step exit 1: the extra (`uv`/`pip`) or `chromium`.
 */
function cli({
  uv = true,
  uvReceipt = false,
  playwright,
  chromium,
  partial = false,
  shebang,
  pathPython = "decoy",
  fail,
}: {
  uv?: boolean
  uvReceipt?: boolean
  playwright: boolean
  chromium: boolean
  partial?: boolean
  shebang?: (python: string) => string
  pathPython?: "decoy" | "cli"
  fail?: "uv" | "pip" | "chromium"
}) {
  const home = tmp()
  const tool = uvReceipt
    ? path.join(home, "custom-tools", "notebooklm-py")
    : uv
      ? path.join(home, "uv", "tools", "notebooklm-py")
      : path.join(home, "venv")
  fs.mkdirSync(path.join(tool, "bin"), { recursive: true })
  if (uvReceipt) fs.writeFileSync(path.join(tool, "uv-receipt.toml"), "[tool]\n")
  const python = path.join(tool, "bin", "python")
  const log = path.join(home, "calls.log")
  const browsers = path.join(home, "ms-playwright")
  const chromiumDir = path.join(browsers, "chromium-1259")
  if (chromium || partial) fs.mkdirSync(chromiumDir, { recursive: true })
  if (chromium && !partial) fs.writeFileSync(path.join(chromiumDir, "INSTALLATION_COMPLETE"), "")
  const probe = (pw: boolean) => JSON.stringify({ version: "0.8.2", playwright: pw, prefix: tool })
  fs.writeFileSync(path.join(home, "probe.json"), probe(playwright))
  fs.writeFileSync(
    path.join(home, "dryrun.txt"),
    [
      "Chrome for Testing 160.0.8195.19 (playwright chromium v1259)",
      `  Install location:    ${chromiumDir}`,
      "  Download url:        https://cdn.example/chrome.zip",
      "",
      "Chrome Headless Shell 160.0.8195.19 (playwright chromium-headless-shell v1259)",
      `  Install location:    ${path.join(browsers, "chromium_headless_shell-1259")}`,
      "",
    ].join("\n")
  )
  script(
    python,
    [
      `if [ "$1" = "-c" ]; then cat "${home}/probe.json"; exit 0; fi`,
      `echo "python $*" >> "${log}"`,
      `if [ "$1 $2 $3 $4" = "-m playwright install --dry-run" ]; then cat "${home}/dryrun.txt"; exit 0; fi`,
      `if [ "$1 $2 $3" = "-m playwright install" ]; then ${fail === "chromium" ? "exit 1" : `mkdir -p "${chromiumDir}"; touch "${chromiumDir}/INSTALLATION_COMPLETE"; exit 0`}; fi`,
      `if [ "$1 $2 $3" = "-m pip install" ]; then ${fail === "pip" ? "exit 1" : `echo '${probe(true)}' > "${home}/probe.json"; exit 0`}; fi`,
      "exit 3",
    ].join("\n")
  )
  fs.writeFileSync(path.join(tool, "bin", "notebooklm"), `${shebang ? shebang(python) : `#!${python}`}\nimport sys\n`, {
    mode: 0o755,
  })
  const pathDir = tmp()
  if (pathPython === "cli") fs.symlinkSync(python, path.join(pathDir, "python3"))
  else {
    // another environment's python: it has a Playwright and a finished Chromium, so reading it would be a lie
    const elsewhere = path.join(home, "elsewhere-chromium")
    fs.mkdirSync(elsewhere)
    fs.writeFileSync(path.join(elsewhere, "INSTALLATION_COMPLETE"), "")
    script(
      path.join(pathDir, "python3"),
      [
        `echo "decoy $*" >> "${log}"`,
        `if [ "$1" = "-c" ]; then echo '{"version": "9.9.9", "playwright": true, "prefix": "/nowhere"}'; exit 0; fi`,
        `if [ "$1 $2 $3 $4" = "-m playwright install --dry-run" ]; then printf 'Chrome (playwright chromium v1)\n  Install location:    ${elsewhere}\n'; exit 0; fi`,
        "exit 0",
      ].join("\n")
    )
  }
  fs.symlinkSync(path.join(tool, "bin", "notebooklm"), path.join(pathDir, "notebooklm"))
  // a fake uv that installs the extra by rewriting the probe, so the plan after it reads the new state
  script(
    path.join(pathDir, "uv"),
    [
      `echo "uv $*" >> "${log}"`,
      fail === "uv" ? "exit 1" : `echo '${probe(true)}' > "${home}/probe.json"`,
      "exit 0",
    ].join("\n")
  )
  return {
    home,
    tool,
    python,
    log,
    chromiumDir,
    env: { PATH: `${pathDir}${path.delimiter}/bin${path.delimiter}/usr/bin` },
  }
}

const row = (checks: { id: string }[], id: string) => checks.find(c => c.id === id) as Record<string, any>
const calls = (log: string) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [])
const action = (c: ReturnType<typeof ctx>, id: string) => SETUP_UNIT.plan(c).actions.find(x => x.id === id)!

// the Google login row as notebooklm 0.4.2 shipped it: this request leaves it alone (cr-modules-029 replaces it)
const LOGIN_AS_BEFORE = {
  id: "notebooklm.login",
  status: "unverified",
  title: "Google login",
  detail: "a login is proved only by reaching a notebook; nothing local shows it",
  fix: "notebooklm login, then dt notebooklm — the owner's step",
}

describe("notebooklm: the vendor CLI, and the Google login left as it was", () => {
  test("CLI absent → blocked, naming the install with the browser extra; present → configured", () => {
    const root = tmp()
    const without = SETUP_UNIT.inspect(ctx(root, { PATH: bins([]) })).checks
    assert.equal(row(without, "notebooklm.cli").status, "blocked")
    assert.match(row(without, "notebooklm.cli").fix, /uv tool install "notebooklm-py\[browser\]"/)
    const withIt = SETUP_UNIT.inspect(ctx(root, { PATH: bins(["notebooklm"]) })).checks
    assert.equal(row(withIt, "notebooklm.cli").status, "configured")
  })

  test("the login browser ok or not, the Google login row is the one 0.4.2 shipped", () => {
    for (const [pw, ch] of [
      [false, false],
      [true, false],
      [true, true],
    ] as const) {
      const checks = SETUP_UNIT.inspect(ctx(tmp(), cli({ playwright: pw, chromium: ch }).env)).checks
      assert.deepEqual(row(checks, "notebooklm.login"), LOGIN_AS_BEFORE)
    }
  })
})

describe("notebooklm: the browser `notebooklm login` drives", () => {
  test("Playwright not importable in the CLI's environment → missing, the fix names the exact commands", () => {
    const m = cli({ playwright: false, chromium: false })
    const b = row(SETUP_UNIT.inspect(ctx(tmp(), m.env)).checks, "notebooklm.login-browser")
    assert.ok(b, "a login-browser row")
    assert.equal(b.status, "missing")
    assert.match(b.detail, /Playwright/)
    assert.match(b.fix, /dt setup notebooklm --allow machine --allow network/)
    assert.ok(b.fix.includes(`uv tool install --force "notebooklm-py[browser]==0.8.2"`), b.fix)
    assert.ok(b.fix.includes(`${m.python} -m playwright install chromium`), b.fix)
    // the crash advice is what follows the install, and names only the vendor's own step, with its trap
    assert.match(
      b.fix,
      /once Chromium is installed, if it crashes \(macOS 15\+\), notebooklm login --browser chrome uses Google Chrome/
    )
    assert.match(
      b.fix,
      /any notebooklm login can print a false "Already logged in\." that only notebooklm auth check --test catches/
    )
    assert.ok(!b.fix.includes("--authorize"), "no step this unit does not offer: " + b.fix)
    assert.ok(!calls(m.log).some(c => c.includes("--dry-run")), "no dry run without Playwright")
  })

  test("Playwright present, no Chromium build for its revision → missing, naming the folder", () => {
    const m = cli({ playwright: true, chromium: false })
    const b = row(SETUP_UNIT.inspect(ctx(tmp(), m.env)).checks, "notebooklm.login-browser")
    assert.equal(b.status, "missing")
    assert.ok(b.detail.includes(m.chromiumDir), b.detail)
    assert.ok(b.fix.includes(`${m.python} -m playwright install chromium`), b.fix)
    assert.ok(!b.fix.includes("uv tool install"), "the extra is already there: " + b.fix)
  })

  test("both present → configured; the install action is done", () => {
    const m = cli({ playwright: true, chromium: true })
    const c = ctx(tmp(), m.env)
    const p = SETUP_UNIT.plan(c)
    assert.equal(row(p.checks, "notebooklm.login-browser").status, "configured")
    const a = p.actions.find(x => x.id === "install-login-browser")
    assert.equal(a?.state, "done")
    assert.deepEqual(SETUP_UNIT.apply(c, a!).changed, [])
  })

  test("CLI absent → the row says so and the action is blocked", () => {
    const c = ctx(tmp(), { PATH: bins([]) })
    const p = SETUP_UNIT.plan(c)
    assert.equal(row(p.checks, "notebooklm.login-browser").status, "missing")
    assert.match(row(p.checks, "notebooklm.login-browser").detail, /notebooklm CLI/)
    assert.equal(p.actions.find(x => x.id === "install-login-browser")?.state, "blocked")
  })

  test("the folder without INSTALLATION_COMPLETE → missing, and the install action runs", () => {
    const m = cli({ playwright: true, chromium: true, partial: true })
    const c = ctx(tmp(), m.env)
    assert.equal(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").status, "missing")
    assert.equal(action(c, "install-login-browser").state, "ready")
  })
})

describe("notebooklm: the install-login-browser action", () => {
  test("ready when the browser is missing, with machine and network effects — the engine runs it only on --allow", () => {
    const m = cli({ playwright: false, chromium: false })
    const a = action(ctx(tmp(), m.env), "install-login-browser")
    assert.equal(a.state, "ready")
    assert.equal(a.runBy, "engine")
    assert.deepEqual(a.effects.map(e => e.kind).sort(), ["machine", "network"])
  })

  test("the only action: no sign-in and no verify in this unit", () => {
    const m = cli({ playwright: true, chromium: true })
    assert.deepEqual(
      SETUP_UNIT.plan(ctx(tmp(), m.env)).actions.map(a => a.id),
      ["install-login-browser"]
    )
  })

  test("a uv tool: reinstall with the browser extra at the installed version, then Chromium with its own python", () => {
    const m = cli({ playwright: false, chromium: false })
    const c = ctx(tmp(), m.env)
    const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
    assert.equal(r.ok, true, r.message)
    const log = calls(m.log)
    const uv = log.findIndex(l => l === `uv tool install --force notebooklm-py[browser]==0.8.2`)
    const pw = log.findIndex(l => l === `python -m playwright install chromium`)
    assert.ok(uv >= 0 && pw > uv, log.join("\n"))
    assert.equal(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").status, "configured")
  })

  test("not a uv tool: pip in the CLI's own environment, then Chromium", () => {
    const m = cli({ uv: false, playwright: false, chromium: false })
    const c = ctx(tmp(), m.env)
    const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
    assert.equal(r.ok, true, r.message)
    const log = calls(m.log)
    assert.ok(log.includes(`python -m pip install notebooklm-py[browser]==0.8.2`), log.join("\n"))
    assert.ok(log.includes(`python -m playwright install chromium`), log.join("\n"))
    assert.ok(!log.some(l => l.startsWith("uv ")), log.join("\n"))
  })

  test("Playwright present, Chromium missing: only Chromium is installed", () => {
    const m = cli({ playwright: true, chromium: false })
    const c = ctx(tmp(), m.env)
    const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
    assert.equal(r.ok, true, r.message)
    const log = calls(m.log)
    assert.ok(!log.some(l => l.startsWith("uv ") || l.includes("pip")), log.join("\n"))
    assert.ok(log.includes(`python -m playwright install chromium`), log.join("\n"))
  })

  test("Chromium present, Playwright missing: only the extra is installed", () => {
    const m = cli({ playwright: false, chromium: true })
    const c = ctx(tmp(), m.env)
    const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
    assert.equal(r.ok, true, r.message)
    const log = calls(m.log)
    assert.ok(
      log.some(l => l.startsWith("uv tool install --force")),
      log.join("\n")
    )
    assert.ok(!log.includes(`python -m playwright install chromium`), log.join("\n"))
  })

  test("the CLI's own python every time, never the python3 on PATH (another environment)", () => {
    for (const uv of [true, false]) {
      const m = cli({ uv, playwright: false, chromium: false })
      const c = ctx(tmp(), m.env)
      assert.equal(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").status, "missing")
      assert.equal(SETUP_UNIT.apply(c, action(c, "install-login-browser")).ok, true)
      assert.equal(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").status, "configured")
      assert.ok(!calls(m.log).some(l => l.startsWith("decoy ")), calls(m.log).join("\n"))
    }
  })

  for (const [which, opts] of [
    ["the extra, by uv", { fail: "uv" }],
    ["the extra, by pip", { uv: false, fail: "pip" }],
    ["Chromium", { fail: "chromium" }],
  ] as const)
    test(`a failed install step (${which}) fails the action and the row stays missing`, () => {
      const m = cli({ playwright: false, chromium: false, ...opts })
      const c = ctx(tmp(), m.env)
      const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
      assert.equal(r.ok, false, r.message)
      assert.match(r.message, /exited 1/)
      assert.equal(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").status, "missing")
    })

  test("every message for a missing CLI names the browser extra", () => {
    const here = import.meta.dirname
    for (const file of ["../bin/notebook.ts", "../src/export.ts"]) {
      const text = fs.readFileSync(path.join(here, file), "utf8")
      assert.ok(!/uv tool install notebooklm-py\b(?!\[)/.test(text), `${file}: a bare uv tool install`)
      assert.ok(!/pip install -U notebooklm-py`, then/.test(text), `${file}: a bare pip install for a missing CLI`)
    }
  })

  test("every Python's working folder is gone when inspect, plan and apply return", () => {
    const m = cli({ playwright: false, chromium: false })
    const c = ctx(tmp(), m.env)
    const was = process.env.TMPDIR
    const t = tmp()
    process.env.TMPDIR = t
    try {
      SETUP_UNIT.inspect(c)
      SETUP_UNIT.apply(c, action(c, "install-login-browser"))
      assert.ok(calls(m.log).length > 0, "the unit ran its pythons")
    } finally {
      // assigning undefined to process.env stores the string "undefined", so an unset TMPDIR is restored by deleting it
      if (was === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = was
    }
    assert.deepEqual(fs.readdirSync(t), [])
  })
})

describe("notebooklm: the CLI's interpreter, wherever the installer put it", () => {
  for (const [form, line] of [
    ["double-quoted (pip, a path with a space)", (py: string) => `'''exec' "${py}" "$0" "$@"`],
    ["unquoted (pip, a long path without a space)", (py: string) => `'''exec' ${py} "$0" "$@"`],
    ["single-quoted (uv)", (py: string) => `'''exec' '${py}' "$0" "$@"`],
  ] as const)
    test(`pip's and uv's /bin/sh launcher, ${form}, names its python on the exec line`, () => {
      const m = cli({ playwright: true, chromium: true, shebang: py => `#!/bin/sh\n${line(py)}\n' '''` })
      const b = row(SETUP_UNIT.inspect(ctx(tmp(), m.env)).checks, "notebooklm.login-browser")
      assert.equal(b.status, "configured", b.detail)
    })

  test("#!/usr/bin/env -S python3 is read past its -S", () => {
    const m = cli({ playwright: true, chromium: true, pathPython: "cli", shebang: () => "#!/usr/bin/env -S python3" })
    const b = row(SETUP_UNIT.inspect(ctx(tmp(), m.env)).checks, "notebooklm.login-browser")
    assert.equal(b.status, "configured", b.detail)
  })

  test("a uv tool outside uv/tools (UV_TOOL_DIR) is known by its uv-receipt.toml: reinstalled with uv, never pip", () => {
    const m = cli({ uv: false, uvReceipt: true, playwright: false, chromium: false })
    const c = ctx(tmp(), m.env)
    assert.ok(row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser").fix.includes("uv tool install --force"))
    const r = SETUP_UNIT.apply(c, action(c, "install-login-browser"))
    assert.equal(r.ok, true, r.message)
    const log = calls(m.log)
    assert.ok(
      log.some(l => l.startsWith("uv tool install --force")),
      log.join("\n")
    )
    assert.ok(!log.some(l => l.includes("pip")), log.join("\n"))
  })

  test("a CLI that is not a Python script: the row says why, and the install is blocked with that reason", () => {
    const m = cli({ playwright: true, chromium: true, shebang: () => "#!/bin/sh" })
    const c = ctx(tmp(), m.env)
    const b = row(SETUP_UNIT.inspect(c).checks, "notebooklm.login-browser")
    assert.equal(b.status, "missing")
    assert.match(b.detail, /not a Python script/)
    const a = action(c, "install-login-browser")
    assert.equal(a.state, "blocked")
    assert.match(a.reason!, /not a Python script/)
  })
})

// The probe the unit hands the CLI's interpreter runs here in a real Python against a fake Playwright on PYTHONPATH,
// so a broken import fails a test instead of the owner's doctor.
const realPython = (() => {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = path.join(d, "python3")
    if (d && fs.existsSync(p)) return p
  }
  return null
})()

function realCli({ playwright = true } = {}) {
  const home = tmp()
  const site = path.join(home, "site")
  const chromiumDir = path.join(home, "ms-playwright", "chromium-1259")
  fs.mkdirSync(chromiumDir, { recursive: true })
  fs.writeFileSync(path.join(chromiumDir, "INSTALLATION_COMPLETE"), "")
  const put = (rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(site, rel)), { recursive: true })
    fs.writeFileSync(path.join(site, rel), body)
  }
  put("notebooklm/__init__.py", "")
  put("notebooklm_py-0.8.2.dist-info/METADATA", "Metadata-Version: 2.1\nName: notebooklm-py\nVersion: 0.8.2\n")
  if (playwright) {
    put("playwright/__init__.py", "")
    put("playwright/sync_api.py", "def sync_playwright(): raise RuntimeError('the probe only imports')\n")
    put(
      "playwright/__main__.py",
      [
        "import os, sys",
        'if sys.argv[1:] == ["install", "--dry-run", "chromium"]:',
        '    print("Chrome for Testing 160.0.8195.19 (playwright chromium v1259)")',
        '    print("  Install location:    " + os.environ["FAKE_PW_CHROMIUM_DIR"])',
        "    sys.exit(0)",
        "sys.exit(3)",
      ].join("\n")
    )
  }
  const bin = path.join(home, "bin")
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, "notebooklm"), `#!${realPython}\nimport sys\nsys.exit(3)\n`, { mode: 0o755 })
  // a python3 ahead of the real one on PATH that answers nothing: only the CLI's shebang names the right one
  script(path.join(bin, "python3"), "exit 1")
  return {
    env: {
      PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      HOME: home,
      PYTHONPATH: site,
      FAKE_PW_CHROMIUM_DIR: chromiumDir,
    },
  }
}

describe("notebooklm: the probe, in a real Python", { skip: !realPython && "no python3 on PATH" }, () => {
  test("the probe imports Playwright in the CLI's own python: present → configured, absent → missing", () => {
    const yes = row(SETUP_UNIT.inspect(ctx(tmp(), realCli().env)).checks, "notebooklm.login-browser")
    assert.equal(yes.status, "configured", yes.detail)
    const no = row(
      SETUP_UNIT.inspect(ctx(tmp(), realCli({ playwright: false }).env)).checks,
      "notebooklm.login-browser"
    )
    assert.equal(no.status, "missing")
    assert.match(no.detail, /Playwright is not importable/)
  })

  test("a json.py in the folder dt runs from is never imported by the probe", () => {
    const m = realCli()
    const evil = tmp()
    const marker = path.join(evil, "imported")
    fs.writeFileSync(path.join(evil, "json.py"), `open(${JSON.stringify(marker)}, "w").close()\nraise SystemExit(9)\n`)
    const was = process.cwd()
    process.chdir(evil)
    try {
      const b = row(SETUP_UNIT.inspect(ctx(tmp(), m.env)).checks, "notebooklm.login-browser")
      assert.equal(b.status, "configured", b.detail)
    } finally {
      process.chdir(was)
    }
    assert.ok(!fs.existsSync(marker), "the cwd's json.py ran")
  })
})
