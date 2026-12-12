// The cr-rnd-007 DealScreen workspace on the real engine: rnd, workflows, roles and users copied, the fixture
// (DealScreen's case, rules, findings, contacts, five bound stub commands, the workflow, the journey and four
// submissions) laid over it, compiled, and every generated mirror rebuilt. Built once per process, copied per call.
//
// Run as a script with `--scratch`, it prints the path of a fresh scratch git copy with its bins linked, for a
// person (or the test stage) to run `/workflow:run` against.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"
import { virginWorkspace, installCopied, run, cleanup, BIN, MODULES } from "../../../../tests/helpers/workspace.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** abs path of fixtures/cr-rnd-007 */
export const FIXTURE = path.join(HERE, "..", "fixtures", "cr-rnd-007")
/** The engine the plan helper's subprocesses run: the one the suite measures with. */
export const DT_ENV: Record<string, string> = { DT_BIN: BIN }
const PLAN_BIN = path.join(MODULES, "workflows", "bin", "install.ts")
export const WORKFLOW = "data/workflows/dealscreen-cre-loan-pre-screen.workflow.md"
export const JOURNEY = "data/rnd/user-journeys/dealscreen-cre-loan-pre-screen.user-journey.md"

const made: string[] = []
const MIRRORED = [
  "rnd/products",
  "rnd/screens",
  "rnd/personas",
  "rnd/user-journeys",
  "rnd/user-stories",
  "rnd/prototypes",
  "dealscreen-loan-submissions",
  "roles",
]

/** Rebuild every generated mirror the fixture's records feed, so `dt check` judges only what was written. */
export function settle(ws: string) {
  for (const c of MIRRORED) {
    const r = run(ws, ["relations", "rebuild", c])
    if (r.status !== 0) throw new Error(`relations rebuild ${c}: ${r.stderr}${r.stdout}`)
  }
}

export function compile(ws: string) {
  const c = run(ws, ["compile"])
  if (c.status !== 0) throw new Error(`compile failed:\n${c.stderr}\n${c.stdout}`)
}

let base: string | null = null
export function dealscreenWorkspace(): string {
  if (!base) {
    base = virginWorkspace()
    installCopied(base, ["rnd", "workflows", "roles", "users"])
    fs.writeFileSync(path.join(base, "package-lock.json"), "{}\n")
    fs.cpSync(FIXTURE, base, { recursive: true })
    compile(base)
    settle(base)
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dt-cr-rnd-007-"))
  made.push(root)
  fs.cpSync(base, root, { recursive: true, verbatimSymlinks: true })
  return root
}

/** node_modules/.bin/{dreamteamer,dt} → the engine's bin; node_modules/.bin/dt-workflows → a shim running the
 *  workspace's copy of the module's bin. `createWorkspace` links the engine with no .bin, and installCopied puts
 *  workflows under modules/, so without these `npx` would reach for the registry. */
export function linkBins(ws: string): void {
  const bin = path.join(ws, "node_modules", ".bin")
  fs.mkdirSync(bin, { recursive: true })
  for (const name of ["dreamteamer", "dt"]) {
    const at = path.join(bin, name)
    fs.rmSync(at, { force: true })
    fs.symlinkSync(BIN, at)
  }
  const shim = path.join(bin, "dt-workflows")
  fs.writeFileSync(shim, `#!/bin/sh\nexec node "${path.join(ws, "modules", "workflows", "bin", "install.ts")}" "$@"\n`)
  fs.chmodSync(shim, 0o755)
}

const git = (cwd: string, args: string[]) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000 })
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}${r.stdout}`)
  return r.stdout
}

/** A copy of `ws` under the OS temp folder, bins linked, committed as one "fixture" commit; returns the copy. */
export function scratchGitCopy(ws: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dt-cr-rnd-007-git-"))
  made.push(root)
  fs.cpSync(ws, root, { recursive: true, verbatimSymlinks: true })
  linkBins(root)
  git(root, ["init", "-q"]) // a no-op on a workspace `dreamteamer init` already made a repo
  git(root, ["config", "user.email", "dana.oren@northwind.example"])
  git(root, ["config", "user.name", "Dana Oren"])
  git(root, ["config", "commit.gpgsign", "false"])
  const ignore = path.join(root, ".gitignore")
  const ignored = fs.existsSync(ignore) ? fs.readFileSync(ignore, "utf8") : ""
  if (!/^\/?node_modules\/?$/m.test(ignored))
    fs.appendFileSync(ignore, `${ignored && !ignored.endsWith("\n") ? "\n" : ""}node_modules/\n`)
  git(root, ["add", "."])
  git(root, ["commit", "-q", "-m", "fixture"])
  return root
}

/** `git status --porcelain` lines. */
export function porcelain(dir: string): string[] {
  return git(dir, ["status", "--porcelain"]).split("\n").filter(Boolean)
}

const split = (text: string) => {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text)
  if (!m) throw new Error("no frontmatter")
  return { doc: yaml.load(m[1]) as any, body: m[2] }
}
function editDoc(file: string, fn: (doc: any) => void) {
  const { doc, body } = split(fs.readFileSync(file, "utf8"))
  fn(doc)
  fs.writeFileSync(file, `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n${body}`)
}
/** The fixture workflow's frontmatter, read from `ws` (a workspace or the fixture folder itself). */
export const readWorkflow = (ws: string) => split(fs.readFileSync(path.join(ws, WORKFLOW), "utf8")).doc
/** YAML-edit the fixture workflow in place. */
export const editWorkflow = (ws: string, fn: (doc: any) => void) => editDoc(path.join(ws, WORKFLOW), fn)
/** YAML-edit the fixture journey in place. */
export const editJourney = (ws: string, fn: (doc: any) => void) => editDoc(path.join(ws, JOURNEY), fn)

/** Run `dt-workflows plan <args>` in `ws` (task 3's bin); `json` is the parsed stdout when it parses. */
export function planJson(ws: string, args: string[]): { status: number; json: any; out: string; err: string } {
  const r = spawnSync("node", [PLAN_BIN, "plan", ...args], {
    cwd: ws,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, ...DT_ENV },
  })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {}
  return { status: r.status ?? -1, json, out: r.stdout, err: r.stderr }
}

export function cleanupDealscreen() {
  for (const r of made.splice(0)) fs.rmSync(r, { recursive: true, force: true })
  if (base) {
    fs.rmSync(base, { recursive: true, force: true })
    base = null
  }
  cleanup()
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (
  process.argv[1] &&
  real(process.argv[1]) === real(fileURLToPath(import.meta.url)) &&
  process.argv.includes("--scratch")
) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "dt-cr-rnd-007-scratch-"))
  fs.cpSync(scratchGitCopy(dealscreenWorkspace()), copy, { recursive: true, verbatimSymlinks: true })
  linkBins(copy)
  cleanupDealscreen()
  console.log(copy)
}
