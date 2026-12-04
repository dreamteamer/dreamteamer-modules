// EVERY MODULE AND EVERY SKILL IS ONE LINE IN EVERY SESSION. The engine prints a module's
// `dreamteamer.description` after its title and id in CLAUDE.md, AGENTS.md and the other harness
// files, above the collection lines that already say what each record is, so it is held to 120
// characters: what the module is for, in one sentence. A harness lists each skill by its name and
// its frontmatter `description` (with `when_to_use`, where a skill has one) at session start, and
// that line is the skill's only trigger, so the two are held to 250 characters together; Claude Code
// cuts a longer one from the end, where the triggers are.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
const MODULES = path.join(ROOT, "modules")
const MODULE_CAP = 120
const SKILL_CAP = 250

/** What a cap counts: the text with runs of whitespace collapsed to one space and trimmed. */
const flat = (s: unknown): string =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()

const moduleIds = fs
  .readdirSync(MODULES, { withFileTypes: true })
  .filter(e => e.isDirectory() && fs.existsSync(path.join(MODULES, e.name, "package.json")))
  .map(e => e.name)

const modules = moduleIds.map(m => {
  const pkg = JSON.parse(fs.readFileSync(path.join(MODULES, m, "package.json"), "utf8"))
  return { file: `${m}/package.json`, description: flat(pkg.dreamteamer?.description) }
})

const skills = moduleIds.flatMap(m => {
  const dir = path.join(MODULES, m, "skills")
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(dir, e.name, "SKILL.md")))
    .map(e => {
      const text = fs.readFileSync(path.join(dir, e.name, "SKILL.md"), "utf8")
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ""
      const fm = (yaml.load(front) ?? {}) as Record<string, unknown>
      return {
        file: `${m}/skills/${e.name}/SKILL.md`,
        description: flat(fm.description),
        whenToUse: flat(fm.when_to_use),
      }
    })
})

test("the walk finds the modules and the skills", () => {
  assert.ok(modules.length > 30, `only ${modules.length} modules found — the walk is broken`)
  assert.ok(skills.length > 30, `only ${skills.length} skills found — the walk is broken`)
})

test("every module's dreamteamer.description is one line of at most 120 characters", () => {
  const missing = modules.filter(m => !m.description).map(m => m.file)
  assert.deepEqual(missing, [], "a module with no dreamteamer.description prints as a bare title")
  const over = modules
    .filter(m => m.description.length > MODULE_CAP)
    .map(m => `${m.file}: ${m.description.length} characters`)
  assert.deepEqual(over, [], "say what the module is for in one sentence; its collection lines say the rest")
})

test("every skill's description, with when_to_use, is at most 250 characters", () => {
  const missing = skills.filter(s => !s.description).map(s => s.file)
  assert.deepEqual(missing, [], "a skill with no description never triggers")
  const over = skills
    .map(s => ({ ...s, n: s.description.length + s.whenToUse.length }))
    .filter(s => s.n > SKILL_CAP)
    .map(s => `${s.file}: ${s.n} characters`)
  assert.deepEqual(
    over,
    [],
    "keep what the skill is for and the situations that trigger it; drop history and procedure"
  )
})
