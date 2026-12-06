// Where things are, and the three template variables — the only module-level knowledge of the machine.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** The workspace root: the nearest ancestor carrying package-lock.json (NOT package.json — a module folder carries one too). */
export const WORKSPACE_ROOT = (() => {
  for (let d = HERE; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, "package-lock.json"))) return d
    if (path.dirname(d) === d) throw new Error("workspace root not found (no package-lock.json above " + HERE + ")")
  }
})()
export const DATA = path.join(WORKSPACE_ROOT, "data")
export const SCRATCH = path.join(WORKSPACE_ROOT, ".perspective")

/** A value that counts: an empty or blank one is unset (ENV D4). */
const present = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== "" ? v : undefined)

/** No engine could be loaded: a script stops on this, with its message and no stack trace (cr-dt-012 h10). */
export class NoEngine extends Error {}

/**
 * The workspace's env values, from the engine's layered reader (cr-dt-012): the process environment, then this
 * workspace's .env, then the user file; an empty value counts as unset and the next layer answers. The winning
 * values alone, read by the workspace's own engine, never by opening .env here. Values stay in-process; nothing
 * here prints them.
 */
export function readEnv(): Record<string, string> {
  const errors: string[] = []
  for (const from of [path.join(WORKSPACE_ROOT, "package.json"), import.meta.url]) {
    try {
      const dt = createRequire(from)("dreamteamer")
      if (typeof dt.layeredEnv !== "function") throw new Error("this engine has no layeredEnv")
      const layered: Map<string, { value: string }> = dt.layeredEnv({ root: WORKSPACE_ROOT }, process.env)
      return Object.fromEntries([...layered].map(([k, v]) => [k, v.value]))
    } catch (e) {
      errors.push(String((e as Error).message).split("\n")[0])
    }
  }
  throw new NoEngine(
    `cannot load the dreamteamer engine from ${WORKSPACE_ROOT}: ${[...new Set(errors)].join("; ")} — install it in ` +
      "the workspace: npm install dreamteamer (or the workspace's own install, such as npm ci)"
  )
}

/** `readEnv()` for a script: with no engine reachable it prints the one message and exits 1, never a stack trace. */
export function envOrExit(): Record<string, string> {
  try {
    return readEnv()
  } catch (e) {
    if (!(e instanceof NoEngine)) throw e
    console.error(`✖ ${e.message}`)
    process.exit(1)
  }
}

/** Run the dreamteamer CLI in the workspace; returns stdout. Throws with stderr on failure. */
export function dt(args: string[], { input }: { input?: string } = {}): string {
  const bin = path.join(WORKSPACE_ROOT, "node_modules", ".bin", "dreamteamer")
  return execFileSync(bin, args, { cwd: WORKSPACE_ROOT, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] })
}

/** The three engine template variables → a real path on THIS machine. An unset var throws, never guesses.
 *  (No sample variable name appears here on purpose: an env template written in a comment reads as
 *  a real undeclared key to a workspace's env checks.) */
export function render(template: string, env: Record<string, string> = envOrExit()): string {
  return template
    .replace(/\$\{userHome\}/g, os.homedir())
    .replace(/\$\{workspaceFolder\}/g, WORKSPACE_ROOT)
    .replace(/\$\{env:([A-Z0-9_]+)\}/g, (_, k: string) => {
      const v = present(process.env[k]) ?? env[k]
      if (v === undefined || v === "") throw new Error(`\${env:${k}} is not set — records never travel resolved`)
      return v.replace(/^~(?=\/|$)/, os.homedir())
    })
}

/** The inverse: a real path → the template a record may carry. Longest-prefix wins; unknown prefixes stay absolute (check-records will refuse them). */
export function templatize(abs: string, env: Record<string, string> = envOrExit()): string {
  const cands: [string, string][] = []
  const repos = (present(process.env.REPOS_FOLDER) ?? env.REPOS_FOLDER ?? "").replace(/^~(?=\/|$)/, os.homedir())
  if (repos) cands.push([repos, "${env:REPOS_FOLDER}"])
  cands.push([WORKSPACE_ROOT, "${workspaceFolder}"], [os.homedir(), "${userHome}"])
  cands.sort((a, b) => b[0].length - a[0].length)
  for (const [pre, tpl] of cands) if (abs === pre || abs.startsWith(pre + "/")) return tpl + abs.slice(pre.length)
  return abs
}

/** ISO-8601 week label, e.g. 2026-W36. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const y = t.getUTCFullYear()
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)
  return `${y}-W${String(w).padStart(2, "0")}`
}

/** The Monday and Sunday of an ISO week, as `YYYY-MM-DD` — the inverse of `isoWeek`. A week record
 *  carries `period` as its forcing field, but a gantt cannot draw `2026-W36`; it needs two dates, and
 *  deriving them everywhere a view is drawn is how three views end up with three Mondays. So the
 *  reader derives them ONCE, here, and writes them onto the record. ISO 8601: week 1 is the week
 *  containing the year's first Thursday, so it may start in December. */
export function isoWeekRange(period: string) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(period))
  if (!m) throw new Error(`not an ISO week: ${period}`)
  const [y, w] = [Number(m[1]), Number(m[2])]
  const jan4 = new Date(Date.UTC(y, 0, 4)) // always in week 1
  const mondayOfW1 = new Date(jan4)
  mondayOfW1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1))
  const start = new Date(mondayOfW1)
  start.setUTCDate(mondayOfW1.getUTCDate() + (w - 1) * 7)
  const end = new Date(start)
  end.setUTCDate(start.getUTCDate() + 6)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  return { start: iso(start), end: iso(end) }
}

export function slug(s: unknown): string {
  return (
    String(s)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "x"
  )
}
