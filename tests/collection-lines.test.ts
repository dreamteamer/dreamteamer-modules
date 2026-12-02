// EVERY COLLECTION IS ONE LINE IN EVERY AGENT FILE. The engine prints a collection as
// `- <name> — <description> Use when <use_when>` in CLAUDE.md, AGENTS.md and the other harness
// files, which every session loads whole, so the two keys together are held to 160 characters:
// what a record is, and when to come to the collection. How to write a record goes in the
// description of the field it is about, where it is read before a first write of that kind.
//
// The engine enforces the same cap in `dt check`, but only from the release that introduced it; this
// test holds every collection in the repository to it on every engine the suite runs.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
const MODULES = path.join(ROOT, "modules")
const CAP = 160

/** What the cap counts: each key with runs of whitespace collapsed to one space and trimmed. */
const flat = (s: unknown): string =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

interface Line {
  file: string
  name: string
  description: string
  useWhen: string
  overlay: boolean
}

const lines: Line[] = walk(MODULES)
  .filter(f => /\/collections\/.*\.collection\.yaml$/.test(f))
  .map(f => {
    const d = (yaml.load(fs.readFileSync(f, "utf8")) ?? {}) as Record<string, unknown>
    return {
      file: path.relative(MODULES, f),
      name: String(d.name ?? ""),
      description: flat(d.description),
      useWhen: flat(d.use_when),
      overlay: d.overlay === true || d.extends !== undefined,
    }
  })

test("the walk finds the collections", () => {
  assert.ok(lines.length > 80, `only ${lines.length} collection sources found — the walk is broken`)
})

test("description and use_when together are at most 160 characters in every collection", () => {
  const over = lines
    .map(l => ({ ...l, n: l.description.length + l.useWhen.length }))
    .filter(l => l.n > CAP)
    .map(l => `${l.file}: ${l.n} characters`)
  assert.deepEqual(over, [], "shorten the pair; move how to write a record into the field it is about")
})

test("every collection that is not an overlay says what a record is, in a sentence", () => {
  const bare = lines.filter(l => !l.overlay && !l.description).map(l => l.file)
  assert.deepEqual(bare, [], "a collection with no description prints as a bare name")
  const open = lines.filter(l => l.description && !/[.!?]$/.test(l.description)).map(l => l.file)
  assert.deepEqual(open, [], "a description is a sentence and ends with one")
})

test("a use_when completes the words `Use when`: it does not repeat them, and it ends its sentence", () => {
  const repeats = lines.filter(l => /^(use )?when\b/i.test(l.useWhen)).map(l => l.file)
  assert.deepEqual(repeats, [], "the listing prints `Use when ` before it")
  const open = lines.filter(l => l.useWhen && !/[.!?]$/.test(l.useWhen)).map(l => l.file)
  assert.deepEqual(open, [])
})
