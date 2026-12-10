#!/usr/bin/env node
// THE .env READ GATE (cr-dt-012, ENV D17). A first-party package reads an env value through the engine — the
// shell, then the workspace's .env, then the user file (`layeredEnv`, `envContext`, `dt resolve`) — and never
// opens a workspace `.env` itself: a second reader is one that misses the user file, parses a quote differently,
// or takes an empty export for a value. This script fails when the source of ANY first-party package, changed or
// not, opens `.env` itself, and names each file and line it finds.
//
//   node scripts/check-env-reads.ts [--root <repo>] [--json]
//
// Exit 0: no read · 1: a read was found (each printed as `file:line  what  the line`) · 2: usage.
//
// WHAT IS SCANNED — each package's shipped source: every code file under `modules/<id>/` (TypeScript and
// JavaScript, Python, shell, and an extensionless file with a shell shebang, such as a shell tool in `bin/`), with
// `test/`, `docs/`, `dist/`, `node_modules/`, `fixtures/` and dot-folders left out. A test reads `.env` on purpose
// — to prove that `dt setup` wrote the workspace's own file — and never ships; `dist/` is the build of the source
// scanned here; `docs/` is history. That is the scan set, by folder and with this reason, and it is not an
// exemption: a hit in a shipped file is never exempt by pattern.
//
// WHAT COUNTS AS OPENING .env — in code: a path join or resolve ending in ".env", a string ending in "/.env" or
// in an interpolation followed by ".env" (`${root}${path.sep}.env`), an fs call on a bare ".env", a constant named
// for ".env" (`const ENV_FILE = ".env"`) used in a join, a resolve or an fs call, Node's own loaders
// (`process.loadEnvFile`, `--env-file`), or a dotenv import; in shell: a sed, grep, awk, cat, source or `.` over a
// .env path, a redirect from one, a .env path built into a word or a variable (`ENVF="$ROOT/.env"`), or
// `--env-file`. A comment line is not code. Stricter than "reaches an fs read": building the path at all is the
// step this gate stops, so a message that wants to name the file names `this workspace's .env` instead. A label or
// a list of file names that holds ".env" without a path around it is not a read.
//
// THE ONE EXEMPTION — docker-workspaces' host file, `<DT_HOME or ~/.dreamteamer>/.env` (`src/containers.ts`:
// `hostEnv`, its setup append, and the two messages that name it). That file holds the container host's own
// settings; it is not a workspace `.env`, and no workspace reads it. The exemption names the file and the exact
// expressions, so a new read in that file, or anywhere else, is a hit.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export interface Hit {
  file: string
  line: number
  what: string
  text: string
}

/** The one exemption: a file and the exact expressions in it, with the reason. */
export const EXEMPT = [
  {
    file: "modules/docker-workspaces/src/containers.ts",
    expressions: ['path.join(hostDir(), ".env")', 'path.join(dir, ".env")'],
    reason:
      "docker-workspaces' host file <DT_HOME or ~/.dreamteamer>/.env holds the container host's own settings: not a workspace .env, and no workspace reads it",
  },
]

/** Folders under a package that are not its shipped source, with the reason in the header above. */
const NOT_SOURCE = new Set(["test", "docs", "dist", "node_modules", "fixtures"])
const CODE = /\.(ts|mts|cts|js|mjs|cjs)$/
const PY = /\.py$/
const SH = /\.(sh|bash|zsh)$/

const RULES: Record<"code" | "py" | "sh", { what: string; re: RegExp }[]> = {
  code: [
    { what: "a path joined to .env", re: /\b(?:join|resolve)\([^)]*["'`]\.env["'`]\s*\)/ },
    { what: "a string ending in /.env", re: /["'`][^"'`\n]*\/\.env["'`]/ },
    { what: "a template ending in .env", re: /(?:\}|\\\\)\.env["'`]/ },
    { what: "Node's own .env loader", re: /\bloadEnvFile\s*\(|--env-file\b/ },
    {
      what: "an fs call on .env",
      re: /\b(?:readFileSync|readFile|createReadStream|openSync|open|existsSync|statSync|accessSync)\(\s*["'`]\.env["'`]/,
    },
    {
      what: "a dotenv import",
      re: /\bfrom\s+["']dotenv(?:\/[^"']*)?["']|\brequire\(\s*["']dotenv(?:\/[^"']*)?["']\s*\)|\bimport\s+["']dotenv(?:\/[^"']*)?["']|\bimport\(\s*["']dotenv/,
    },
  ],
  py: [
    { what: "a dotenv import", re: /\bfrom\s+dotenv\s+import\b|\bimport\s+dotenv\b|\bload_dotenv\s*\(/ },
    { what: "a path joined to .env", re: /["']\.env["']\s*\)|\/\s*["']\.env["']/ },
    { what: "Node's own .env loader", re: /--env-file\b/ },
  ],
  sh: [
    {
      what: "a shell read of .env",
      re: /(?:^|[\s;&|(`$])(?:sed|grep|egrep|awk|cat|head|tail|source|\.)\s[^#\n]*\.env(?=["'\s;)|`]|$)/,
    },
    { what: "a redirect from .env", re: /<\s*["']?[^\s"'<>]*\.env(?=["'\s;)|]|$)/ },
    { what: "a .env path built in shell", re: /(?:\/|=["']?)\.env(?=["'\s;)|`]|$)/ },
    { what: "Node's own .env loader", re: /--env-file\b/ },
  ],
}

const isShellScript = (file: string): boolean => {
  try {
    const head = fs.readFileSync(file, "utf8").slice(0, 64)
    return /^#!.*\b(?:ba|z|da)?sh\b/.test(head)
  } catch {
    return false
  }
}

/** Every shipped source file of every package under `<root>/modules`, as repo-relative POSIX paths. */
export function scanSet(root: string): string[] {
  const out: string[] = []
  const modules = path.join(root, "modules")
  if (!fs.existsSync(modules)) return out
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!NOT_SOURCE.has(e.name)) walk(p)
      } else if (
        e.isFile() &&
        (CODE.test(e.name) || PY.test(e.name) || SH.test(e.name) || (!path.extname(e.name) && isShellScript(p)))
      )
        out.push(path.relative(root, p).split(path.sep).join("/"))
    }
  }
  for (const m of fs.readdirSync(modules, { withFileTypes: true }))
    if (m.isDirectory() && !m.name.startsWith(".")) walk(path.join(modules, m.name))
  return out.sort()
}

const isComment = (line: string, kind: "code" | "py" | "sh") => {
  const t = line.trim()
  if (kind === "code") return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")
  return t.startsWith("#")
}

/** A constant a file names for ".env" (`const ENV_FILE = ".env"`, `ENV_FILE = ".env"` in Python): the rule that
 *  catches it used in a join, a resolve or an fs call on a later line. null when the file names none. Shell needs no
 *  such rule: building a .env path into a variable is already a hit there. */
function namedEnvConstants(lines: string[], kind: "code" | "py" | "sh"): { what: string; re: RegExp } | null {
  if (kind === "sh") return null
  const decl =
    kind === "code"
      ? /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[\w$]+\s*)?=\s*["'`]\.env["'`]/
      : /^\s*([A-Za-z_]\w*)\s*(?::\s*\w+\s*)?=\s*["']\.env["']/
  const names = lines
    .filter(l => !isComment(l, kind))
    .flatMap((l): string[] => {
      const m = decl.exec(l)
      return m ? [m[1]] : []
    })
  if (!names.length) return null
  const any = names.map(n => n.replace(/\$/g, "\\$")).join("|")
  const use =
    kind === "code"
      ? `\\b(?:join|resolve|readFileSync|readFile|createReadStream|openSync|open|existsSync|statSync|accessSync|loadEnvFile)\\([^)]*(?<![\\w$.])(?:${any})(?![\\w$])`
      : `(?:\\bjoin\\(|\\bopen\\(|\\bPath\\(|/\\s*)[^)]*(?<![\\w.])(?:${any})(?!\\w)`
  return { what: `a constant for .env (${names.join(", ")}) opened`, re: new RegExp(use) }
}

/** Every line of a shipped source that opens `.env` itself, the one exemption left out. */
export function findEnvReads(root: string): Hit[] {
  const hits: Hit[] = []
  for (const file of scanSet(root)) {
    const kind = CODE.test(file) ? "code" : PY.test(file) ? "py" : "sh"
    const exempt = EXEMPT.find(x => x.file === file)
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n")
    const named = namedEnvConstants(lines, kind)
    lines.forEach((text, i) => {
      if (isComment(text, kind)) return
      const rest = exempt ? exempt.expressions.reduce((t, x) => t.split(x).join(""), text) : text
      const rules = named ? [...RULES[kind], named] : RULES[kind]
      for (const rule of rules)
        if (rule.re.test(rest)) {
          hits.push({ file, line: i + 1, what: rule.what, text: text.trim() })
          break
        }
    })
  }
  return hits
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2)
  const at = args.indexOf("--root")
  if (at >= 0 && !args[at + 1]) {
    console.error("usage: node scripts/check-env-reads.ts [--root <repo>] [--json]")
    process.exit(2)
  }
  const root = path.resolve(at >= 0 ? args[at + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), ".."))
  const hits = findEnvReads(root)
  if (args.includes("--json")) console.log(JSON.stringify(hits, null, 2))
  else if (hits.length) {
    console.error(`✖ ${hits.length} first-party source line(s) open .env themselves — read through the engine instead:`)
    for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.what}  ${h.text}`)
  } else
    console.log(
      `✔ no first-party package opens .env itself (${scanSet(root).length} shipped source files; one exemption: ${EXEMPT[0].file}, the container host's own file)`
    )
  process.exit(hits.length ? 1 : 0)
}
