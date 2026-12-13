// The notebooklm SETUP UNIT (setup contribution, version 1): the vendor CLI on PATH, the browser its
// `notebooklm login` drives, and a Google login that no local check can prove — reported as unverified until a
// notebook is actually reached (using-notebooklm).
//
// WHY THE BROWSER IS ITS OWN ROW. `uv tool install notebooklm-py` gives a working CLI with no Playwright in its
// environment, and nothing said so until `notebooklm login` failed "Playwright not installed": doctor read DEGRADED
// on the login alone, and setup had nothing to offer. The login needs two things, both read from the CLI's OWN
// interpreter (its shebang, or the /bin/sh launcher pip and uv write for a long path), never a python on PATH:
// `playwright.sync_api` importable, and a finished Chromium build (Playwright's INSTALLATION_COMPLETE marker) at the
// folder Playwright's dry run names for its revision — a build of another revision, or an interrupted download, does
// not count. The install action puts in only what is missing, with the person's --allow.
//
// Every Python this unit starts runs in a fresh empty folder: `python -c` and `python -m` put the working folder on
// sys.path, so a json.py beside wherever dt was run would otherwise run inside dt doctor.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

/** What the engine hands a setup unit: the workspace root and the environment to run in. */
export interface SetupContext {
  root?: string
  env?: NodeJS.ProcessEnv
}

const onPath = (env: NodeJS.ProcessEnv, bin: string) => {
  for (const d of (env.PATH ?? "").split(path.delimiter)) {
    if (!d) continue
    const p = path.join(d, bin)
    try {
      fs.accessSync(p, fs.constants.X_OK)
      if (fs.statSync(p).isFile()) return p
    } catch {
      // not here
    }
  }
  return null
}

const INSTALL_CLI = `uv tool install "notebooklm-py[browser]"`
const ALLOW = "dt setup notebooklm --allow machine --allow network"
const CHROME =
  `once Chromium is installed, if it crashes (macOS 15+), notebooklm login --browser chrome uses Google Chrome; ` +
  `any notebooklm login can print a false "Already logged in." that only notebooklm auth check --test catches`

// what the CLI's own interpreter reports: its installed version, whether the login's Playwright imports there, and
// its prefix (a uv tool keeps uv's receipt there)
const PROBE = [
  "import json, sys",
  'r = {"version": None, "playwright": False, "prefix": sys.prefix}',
  "try:",
  "    import importlib.metadata as m",
  '    r["version"] = m.version("notebooklm-py")',
  "except Exception:",
  "    pass",
  "try:",
  "    import playwright.sync_api",
  '    r["playwright"] = True',
  "except Exception:",
  "    pass",
  "print(json.dumps(r))",
].join("\n")

interface Machine {
  /** the CLI on PATH, and its interpreter — null when there is no CLI or its interpreter cannot be read */
  cli: string | null
  python: string | null
  /** installed by `uv tool install` — reinstalled with uv, never with pip */
  uvTool: boolean
  version: string | null
  playwright: boolean
  /** where Playwright installs Chromium for its revision, and whether a finished build is there */
  chromium: string | null
  chromiumPresent: boolean
  /** why the probe could not answer, when it could not */
  problem?: string
}

/** Run `fn` with a fresh empty folder to start every Python in, removed afterwards. */
function inEmptyDir<T>(fn: (cwd: string) => T): T {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dt-notebooklm-"))
  try {
    return fn(cwd)
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd: string) =>
  spawnSync(cmd, args, { env, cwd, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] })

/**
 * The interpreter a script starts: `#!/abs/python`, `#!/usr/bin/env [-S] python3` resolved on PATH, or the `#!/bin/sh`
 * launcher pip and uv write for an interpreter path too long (or with a space) for a shebang, whose second line is
 * `'''exec' <python> "$0" "$@"` with the path double-quoted (pip, a space), bare (pip, a long path) or single-quoted
 * (uv).
 */
function interpreterOf(script: string, env: NodeJS.ProcessEnv): string | null {
  let lines: string[]
  try {
    lines = fs.readFileSync(fs.realpathSync(script), "utf8").split("\n", 3)
  } catch {
    return null
  }
  const m = /^#!\s*(\S+)((?:\s+\S+)*)/.exec(lines[0])
  if (!m) return null
  if (path.basename(m[1]) === "env") {
    const word = m[2]
      .trim()
      .split(/\s+/)
      .find(w => w && !w.startsWith("-"))
    return word ? onPath(env, word) : null
  }
  if (path.basename(m[1]) === "sh") {
    const exec = /^'''exec' (?:"([^"]+)"|'([^']+)'|(\S+)) "\$0" "\$@"/.exec(lines[1] ?? "")
    if (exec) return exec[1] ?? exec[2] ?? exec[3]
  }
  return m[1]
}

function machine(env: NodeJS.ProcessEnv, cwd: string): Machine {
  const none: Machine = {
    cli: null,
    python: null,
    uvTool: false,
    version: null,
    playwright: false,
    chromium: null,
    chromiumPresent: false,
  }
  const cli = onPath(env, "notebooklm")
  if (!cli) return { ...none, problem: "needs the notebooklm CLI first" }
  const python = interpreterOf(cli, env)
  if (!python) return { ...none, cli, problem: `cannot read the notebooklm CLI's interpreter from ${cli}` }
  // only a python is handed the probe: any other interpreter would run it as its own language
  if (!/^python[\d.]*$/.test(path.basename(python)))
    return { ...none, cli, problem: `the notebooklm on PATH (${cli}) is not a Python script` }
  const probe = run(python, ["-c", PROBE], env, cwd)
  let answer: { version?: string | null; playwright?: boolean; prefix?: string | null }
  try {
    answer = JSON.parse(probe.stdout)
  } catch {
    return { ...none, cli, python, problem: `the CLI's python (${python}) did not answer the probe` }
  }
  // a uv tool environment carries uv's receipt wherever UV_TOOL_DIR put it (and has no pip of its own)
  const uvTool =
    (!!answer.prefix && fs.existsSync(path.join(answer.prefix, "uv-receipt.toml"))) ||
    fs.realpathSync(cli).split(path.sep).join("/").includes("/uv/tools/")
  const m: Machine = {
    ...none,
    cli,
    python,
    uvTool,
    version: answer.version ?? null,
    playwright: answer.playwright === true,
  }
  if (!m.playwright) return m
  const dry = run(python, ["-m", "playwright", "install", "--dry-run", "chromium"], env, cwd)
  const loc = /\(playwright chromium v\d+\)\s*\r?\n\s*Install location:\s*(.+)/.exec(dry.stdout ?? "")
  if (!loc) return { ...m, problem: "Playwright's dry run named no Chromium folder" }
  m.chromium = loc[1].trim()
  // Playwright writes this marker last: a folder without it is a download that did not finish
  m.chromiumPresent = fs.existsSync(path.join(m.chromium, "INSTALLATION_COMPLETE"))
  return m
}

const browserReady = (m: Machine) => m.playwright && m.chromiumPresent
const extraSpec = (m: Machine) => `notebooklm-py[browser]${m.version ? `==${m.version}` : ""}`

/** The commands that put the login browser in place, by hand — what the install action runs. */
function browserFix(m: Machine): string {
  if (!m.python) return `${INSTALL_CLI}, then its python -m playwright install chromium; ${CHROME}`
  const steps: string[] = []
  if (!m.playwright)
    steps.push(m.uvTool ? `uv tool install --force "${extraSpec(m)}"` : `${m.python} -m pip install "${extraSpec(m)}"`)
  steps.push(`${m.python} -m playwright install chromium`)
  return `${ALLOW}, or by hand: ${steps.join(" && ")}; ${CHROME}`
}

function checksOf(m: Machine) {
  return [
    m.cli
      ? { id: "notebooklm.cli", status: "configured", title: "notebooklm CLI", detail: "on PATH" }
      : {
          id: "notebooklm.cli",
          status: "blocked",
          title: "notebooklm CLI",
          detail: "notebooklm is not on PATH",
          fix: `${INSTALL_CLI} — the using-notebooklm skill`,
        },
    browserReady(m)
      ? {
          id: "notebooklm.login-browser",
          status: "configured",
          title: "login browser",
          detail: `Playwright and Chromium at ${m.chromium}`,
        }
      : {
          id: "notebooklm.login-browser",
          status: "missing",
          title: "login browser",
          detail:
            m.problem ??
            (!m.playwright
              ? `Playwright is not importable in the CLI's environment (${m.python}) — notebooklm login cannot open a browser`
              : `no finished Chromium build at ${m.chromium} — notebooklm login cannot open a browser`),
          fix: browserFix(m),
        },
    {
      id: "notebooklm.login",
      status: "unverified",
      title: "Google login",
      detail: "a login is proved only by reaching a notebook; nothing local shows it",
      fix: "notebooklm login, then dt notebooklm — the owner's step",
    },
  ]
}

export function inspect(ctx: SetupContext) {
  return { checks: inEmptyDir(cwd => checksOf(machine(ctx.env ?? {}, cwd))) }
}

export function plan(ctx: SetupContext, _inputs = {}) {
  const m = inEmptyDir(cwd => machine(ctx.env ?? {}, cwd))
  const ready = browserReady(m)
  return {
    checks: checksOf(m),
    needs: [] as never[],
    actions: [
      {
        id: "install-login-browser",
        title: "install the browser notebooklm login drives (the CLI's browser extra and Playwright's Chromium)",
        effects: [
          {
            kind: "machine",
            detail: "reinstalls the notebooklm CLI with its browser extra; Chromium in Playwright's cache",
          },
          { kind: "network", detail: "fetches notebooklm-py[browser] and a Chromium build" },
        ],
        runBy: "engine" as const,
        state: ready ? "done" : "ready",
        ...(ready || m.python ? {} : { state: "blocked", reason: m.problem }),
      },
    ],
  }
}

const failed = (message: string) => ({ ok: false, changed: [] as string[], message })

export function apply(ctx: SetupContext, action: { id: string; state?: string }) {
  if (action.state === "done") return { ok: true, changed: [] as string[], message: "nothing to do" }
  if (action.id !== "install-login-browser")
    return failed(`no action ${action.id} — sign-in is the owner's, through the vendor CLI`)
  const env = ctx.env ?? {}
  return inEmptyDir(cwd => {
    const step = (cmd: string, args: string[]) => {
      const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit", timeout: 900_000 })
      return r.status === 0 ? null : failed(`${cmd} ${args.join(" ")} exited ${r.status ?? r.error?.message}`)
    }
    let m = machine(env, cwd)
    if (!m.python) return failed(m.problem ?? "no notebooklm CLI")
    if (!m.playwright) {
      const err = m.uvTool
        ? step("uv", ["tool", "install", "--force", extraSpec(m)])
        : step(m.python, ["-m", "pip", "install", extraSpec(m)])
      if (err) return err
      // the extra's Playwright names its own Chromium revision: ask again, and install Chromium only if it is missing
      m = machine(env, cwd)
      if (!m.python || !m.playwright) return failed(m.problem ?? "Playwright is still not importable after the install")
    }
    if (!m.chromiumPresent) {
      const err = step(m.python, ["-m", "playwright", "install", "chromium"])
      if (err) return err
    }
    return {
      ok: true,
      changed: [] as string[],
      message: "the notebooklm CLI's browser extra and Chromium are installed",
    }
  })
}

export const SETUP_UNIT = Object.freeze({ id: "notebooklm", version: 1, inputs: [], inspect, plan, apply })
