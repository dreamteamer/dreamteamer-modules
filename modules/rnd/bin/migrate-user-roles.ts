#!/usr/bin/env node
// migrate-user-roles — move a workspace's stories and journeys from `personas` to `user_roles` (rnd 0.13, cr-rnd-006),
// for a workspace the engine's own `dt rename-field` cannot reach: one already updated to 0.13 (the package no longer
// has `personas`, so rename-field answers `no field "personas"`), or one whose `dt update` refused because a source of
// its own still names the field. On 0.12.x with nothing naming the field, UPDATING's rename-field route does the same.
//
//   npm install --save-exact @dreamteamer/rnd@<version>                  # installs; nothing compiles yet
//   node node_modules/@dreamteamer/rnd/dist/bin/migrate-user-roles.js --dry-run   # records to move, positions to edit
//   node node_modules/@dreamteamer/rnd/dist/bin/migrate-user-roles.js --write
//   … [--root <workspace>] [--json]
//   then: npx dreamteamer compile · npx dreamteamer relations rebuild rnd/personas · npx dreamteamer check
//
// What changes, per record of rnd/user-stories and rnd/user-journeys (found through the workspace's own engine, so
// any folder, suffix or parent-placed storage is found):
//   a top-level `personas` and no `user_roles`   the key token becomes `user_roles`; every other byte is kept
//   both keys                                     one `user_roles` block: its values, then each `personas` value
//                                                 it does not already hold, in order; `personas` goes (merged)
//   an indented key (a step's `persona`)          never touched
// Every new text is re-parsed before the first write: its `user_roles` must equal the roles it had, no `personas`
// may remain, and every other top-level key must be unchanged — any mismatch refuses the whole write (exit 1).
// Positions — a workspace source that still names `personas` as a field of either collection — are listed, never
// rewritten: from the engine's own rename walk while the compiled descriptor still has the field, else from a
// field-level match over the workspace's YAML sources (which does not follow a filter hop from another collection).
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"
import yaml from "js-yaml"
import { engineEntry } from "../lib/engineEntry.ts"
import { findWorkspace } from "../lib/findWorkspace.ts"
import { dropKeys, addBlock } from "./migrate-journey-steps.ts"

export const COLLECTIONS = ["rnd/user-stories", "rnd/user-journeys"] as const
const FROM = "personas"
const TO = "user_roles"
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/

/** A value read as a list: null, undefined and [] are none, a scalar is one. */
export const asList = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : [v])
const union = (a: unknown[], b: unknown[]) => {
  const out = [...a]
  for (const x of b) if (!out.some(y => JSON.stringify(y) === JSON.stringify(x))) out.push(x)
  return out
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function front(text: string): { fm: Record<string, any>; inner: string; rest: string } | null {
  const m = FRONTMATTER.exec(text)
  if (!m) return null
  const loaded = yaml.load(m[1])
  const fm = loaded && typeof loaded === "object" && !Array.isArray(loaded) ? (loaded as Record<string, any>) : {}
  return { fm, inner: m[1], rest: text.slice(m.index + m[0].length) }
}

/** The text with its top-level `personas` moved to `user_roles`; null when the front matter has no `personas`. */
export function moveRoles(text: string): { text: string; roles: unknown[]; merged: boolean } | null {
  const f = front(text)
  if (!f || !Object.hasOwn(f.fm, FROM)) return null
  if (!Object.hasOwn(f.fm, TO)) {
    // only the key token moves: the value is kept exactly as written, a scalar or an empty value included
    const start = text.indexOf(f.inner)
    const lines = f.inner.split(/(?<=\n)/)
    const i = lines.findIndex(l => new RegExp(`^${FROM}:(?=\\s|$)`).test(l))
    lines[i] = TO + lines[i].slice(FROM.length)
    const out = text.slice(0, start) + lines.join("") + text.slice(start + f.inner.length)
    return { text: out, roles: asList(f.fm[FROM]), merged: false }
  }
  const roles = union(asList(f.fm[TO]), asList(f.fm[FROM]))
  const out = roles.length ? addBlock(dropKeys(text, [FROM, TO]), TO, roles) : dropKeys(text, [FROM])
  return { text: out, roles, merged: true }
}

/** Why the new text loses or changes something the old one held; null when it keeps everything. */
export function lossIn(oldText: string, newText: string, merged: boolean): string | null {
  const a = front(oldText)
  const b = front(newText)
  if (!a || !b) return "the front matter does not parse after the edit"
  if (Object.hasOwn(b.fm, FROM)) return `${FROM} is still there`
  const want = merged ? union(asList(a.fm[TO]), asList(a.fm[FROM])) : asList(a.fm[FROM])
  if (!same(asList(b.fm[TO]), want)) return `${TO} is ${JSON.stringify(b.fm[TO])}, expected ${JSON.stringify(want)}`
  for (const k of new Set([...Object.keys(a.fm), ...Object.keys(b.fm)])) {
    if (k === FROM || k === TO) continue
    if (!same(a.fm[k], b.fm[k])) return `${k} changed`
  }
  if (a.rest !== b.rest) return "the body changed"
  return null
}

export interface Position {
  file: string
  at: string
}

/** Strip a view's or binding's `collections/` prefix: they write `collections/rnd/user-stories`. */
const collectionOf = (v: unknown) => (typeof v === "string" ? v.replace(/^collections\//, "") : null)
const TEMPLATE = new RegExp(`\\{\\{\\s*${FROM}\\b`)
const isField = (v: unknown) => v === FROM || v === `-${FROM}`

function walkValues(v: unknown, at: string, visit: (v: unknown, at: string, key: string | null) => void) {
  if (Array.isArray(v)) v.forEach((x, i) => walkValues(x, `${at}[${i}]`, visit))
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      const here = at ? `${at}.${k}` : k
      visit(x, here, k)
      walkValues(x, here, visit)
    }
  else visit(v, at, null)
}

/** The field positions in one parsed source that still name `personas` on a story or a journey. */
export function positionsIn(file: string, doc: unknown): Position[] {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return []
  const d = doc as Record<string, any>
  const out: Position[] = []
  const add = (at: string) => out.push({ file, at })
  const name = typeof d.name === "string" ? d.name : null
  if (name && (COLLECTIONS as readonly string[]).includes(name) && d.fields !== undefined) {
    if (d.fields && Object.hasOwn(d.fields, FROM)) add(`fields.${FROM}`)
    walkValues(d.display, "display", (v, at, key) => {
      if (key === null && isField(v)) add(at)
      else if (key === "unit_field" && v === FROM) add(at)
    })
    walkValues(d.constraints, "constraints", (_v, at, key) => {
      if (key === FROM) add(at)
    })
    walkValues(d, "", (v, at, key) => {
      if (typeof v === "string" && TEMPLATE.test(v) && !at.startsWith("fields.") && key !== null) add(at)
    })
    for (const [f, spec] of Object.entries<any>(d.fields ?? {}))
      for (const [k, v] of Object.entries<any>(spec ?? {}))
        if (k === "unit_field" && v === FROM) add(`fields.${f}.${k}`)
    return [...new Map(out.map(p => [p.at, p])).values()]
  }
  if (name === "rnd/personas" && d.fields !== undefined) {
    for (const [f, spec] of Object.entries<any>(d.fields ?? {}))
      if (spec?.mirror_of === FROM && (COLLECTIONS as readonly string[]).includes(spec?.type))
        add(`fields.${f}.mirror_of`)
    return out
  }
  const over = collectionOf(d.collection)
  if (over && (COLLECTIONS as readonly string[]).includes(over)) {
    walkValues(d, "", (v, at, key) => {
      if (key === FROM) add(at)
      else if (key === null && at.startsWith("display") && isField(v)) add(at)
    })
  }
  return out
}

const SOURCE = /\.(collection|ui-view|command-binding)\.ya?ml$/
const SKIP = new Set(["node_modules", "git_modules"])

/** Every collection, ui-view and command-binding source the workspace authors itself (never node_modules or data). */
export function sourceFiles(root: string, dataDir: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".") || SKIP.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (path.resolve(p) !== path.resolve(dataDir)) walk(p)
      } else if (e.isFile() && SOURCE.test(e.name)) out.push(p)
    }
  }
  walk(root)
  return out
}

const rel = (root: string, p: string) => path.relative(root, p).split(path.sep).join("/")

export function matchedPositions(root: string, dataDir: string): Position[] {
  const out: Position[] = []
  for (const f of sourceFiles(root, dataDir)) {
    let doc: unknown
    try {
      doc = yaml.load(fs.readFileSync(f, "utf8"))
    } catch {
      continue
    }
    out.push(...positionsIn(rel(root, f), doc))
  }
  return out
}

export interface Plan {
  root: string
  stories: number
  journeys: number
  roles: number
  merged: number
  writes: { file: string; text: string; merged: boolean }[]
  positions: Position[]
  problems: string[]
}

/** The plan over the record files handed in (per collection) and the positions found — pure but for the reads. */
export function plan(root: string, files: Map<string, string[]>, positions: Position[]): Plan {
  const p: Plan = { root, stories: 0, journeys: 0, roles: 0, merged: 0, writes: [], positions, problems: [] }
  for (const c of COLLECTIONS) {
    for (const file of files.get(c) ?? []) {
      const text = fs.readFileSync(file, "utf8")
      let moved: ReturnType<typeof moveRoles>
      try {
        moved = moveRoles(text)
      } catch (e) {
        p.problems.push(`${rel(root, file)}: front matter does not parse (${(e as Error).message.split("\n")[0]})`)
        continue
      }
      if (!moved) continue
      const loss = lossIn(text, moved.text, moved.merged)
      if (loss) {
        p.problems.push(`${rel(root, file)}: ${loss}`)
        continue
      }
      p.writes.push({ file, text: moved.text, merged: moved.merged })
      if (c === "rnd/user-stories") p.stories++
      else p.journeys++
      p.roles += moved.roles.length
      if (moved.merged) p.merged++
    }
  }
  return p
}

export const planLine = (p: Plan) =>
  `stories ${p.stories} · journeys ${p.journeys} · roles ${p.roles} · merged ${p.merged} · positions ${p.positions.length}`

/** The workspace's own engine (as migrate-change-request-stage opens it). */
async function engineOf(root: string) {
  const pkg = createRequire(path.join(root, "package.json")).resolve("dreamteamer/package.json")
  const apiFile = engineEntry(path.dirname(pkg))
  if (!apiFile) throw new Error(`${path.dirname(pkg)}: the engine's package.json exports no API`)
  return import(pathToFileURL(apiFile).href)
}

const NO_RUNTIME =
  "no compiled runtime — on a fresh clone run npm ci and npx dreamteamer compile on the rnd you have now (0.12.x), before installing the new one; then run this again. nothing was written."

export async function main(argv = process.argv.slice(2), out: (l: string) => void = console.log) {
  const flag = (n: string) => argv.includes(`--${n}`)
  const rootAt = argv.indexOf("--root")
  const root = rootAt >= 0 ? path.resolve(argv[rootAt + 1] ?? "") : findWorkspace()
  if (!root || !fs.existsSync(path.join(root, "package.json"))) {
    out("no workspace here — run it from the workspace root (the folder with package.json), or pass --root")
    return 1
  }
  const write = flag("write")
  const json = flag("json")
  let dataDir = path.join(root, "data")
  try {
    const dp = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))?.dreamteamer?.data_path
    if (typeof dp === "string" && dp) dataDir = path.resolve(root, dp)
  } catch {
    /* the default */
  }

  const dt = await engineOf(root)
  // read THIS workspace, even when it sits inside another (the engine climbs out otherwise)
  ;(globalThis as Record<symbol, unknown>)[Symbol.for("dreamteamer.workspace")] = root
  let ws: any, store: any
  try {
    ws = await dt.openWorkspace(root)
    store = new dt.Store(ws)
  } catch {
    out(NO_RUNTIME)
    return 1
  }
  const present = COLLECTIONS.filter(c => store.descriptors?.has?.(c))
  if (!present.length) {
    out(NO_RUNTIME)
    return 1
  }
  const files = new Map<string, string[]>()
  for (const c of present)
    files.set(
      c,
      [...(store.ids(c) as Map<string, string>).values()].map(f => path.resolve(root, f))
    )

  // positions: the engine's own rename walk while a compiled descriptor still has the field, else the field match
  let positions: Position[] = []
  const withField = present.filter(c => store.descriptor(c)?.fields?.[FROM] !== undefined)
  if (withField.length && typeof dt.renameFieldPlan === "function") {
    for (const c of withField)
      for (const pos of dt.renameFieldPlan(ws, store, c, FROM, TO).positions ?? [])
        positions.push({ file: String(pos.rel ?? pos.file ?? ""), at: String(pos.at ?? "") })
    if (withField.length < present.length) positions.push(...matchedPositions(root, dataDir))
  } else positions = matchedPositions(root, dataDir)
  positions = [...new Map(positions.map(p => [`${p.file}#${p.at}`, p])).values()]

  const p = plan(root, files, positions)
  if (json)
    out(JSON.stringify({ ...p, writes: p.writes.map(w => ({ file: rel(root, w.file), merged: w.merged })) }, null, 2))
  else {
    out(`workspace ${root}`)
    for (const w of p.writes)
      out(`${write && !p.problems.length ? "✔" : "·"} ${rel(root, w.file)}${w.merged ? "  merged" : ""}`)
    for (const pos of p.positions)
      out(`! ${pos.file}: ${pos.at} names ${FROM} — rename it to ${TO}, or delete it where ${TO} is already declared`)
    for (const pr of p.problems) out(`✖ ${pr}`)
  }
  if (p.problems.length) {
    if (!json) out(`refusing to write: ${p.problems.length} problem(s). nothing was written.`)
    return 1
  }
  if (write) for (const w of p.writes) fs.writeFileSync(w.file, w.text)
  if (!json) {
    out(planLine(p))
    if (write)
      out("then: npx dreamteamer compile · npx dreamteamer relations rebuild rnd/personas · npx dreamteamer check")
    else if (p.writes.length) out("run again with --write to apply it")
  }
  return 0
}

const self = fs.realpathSync(fileURLToPath(import.meta.url))
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === self)
  main().then(code => {
    process.exitCode = code
  })
