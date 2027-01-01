// CORE IS A MODULE PRESET, PINNED (cr-dt-008, task 3; rnd/tests dreamteamer-modules/core-preset).
//
// From core 0.12 `@dreamteamer/core` ships no source: its manifest's `dreamteamer.preset` maps seventeen small
// modules to exact versions, and the engine (0.49) installs them as the set. The map is pinned once, here,
// to versions no later change of this candidate moves; the test holds the map to every member's own
// package.json, so a member bumped after the pin fails it. The members together still declare every template
// variable core 0.11 declared and every env key but the two that left core with its connectors (cr-modules-018,
// core 0.13.0): no member declares LINKEDIN_USER_AGENT or WORK_CALENDARS, which @dreamteamer/connectors-linkedin
// and @dreamteamer/connectors-google-workspace declare. A fresh workspace that runs `dt install @dreamteamer/core`
// compiles the very collection set core 0.11 compiled (frozen in tests/fixtures/core-0.11-collections.json).
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import yaml from "js-yaml"
import {
  ROOT,
  pkgOf,
  packedInto,
  packedFiles,
  virginWorkspace,
  run,
  cleanup,
  engineMeets,
  ENGINE,
  ENGINE_VERSION,
} from "./helpers/workspace.ts"
import { atLeast } from "./helpers/atLeast.ts"

after(cleanup)
const MEMBERS = [
  "assets",
  "users",
  "companies",
  "contacts",
  "engagements",
  "tasks",
  "projects",
  "meetings",
  "recordings",
  "meeting-docs",
  "files",
  "workflows",
  "sessions",
  "metrics",
  "roles",
  "responsibilities",
  "artifacts",
]
const CORE_011 = {
  env: ["LINKEDIN_USER_AGENT", "TRANSCRIPTION_HOME", "WORK_CALENDARS"],
  vars: ["FILES_FOLDER", "INBOX_FOLDERS", "SESSIONS_FOLDER"],
}
/** The env keys that left core 0.13.0 (cr-modules-018), each with the connector that declares it now. */
/** The key names a package's `dreamteamer.env` declares: a bare string, or an entry object's `name` (cr-dt-012). */
const envNames = (m: string): string[] =>
  (pkgOf(m).dreamteamer.env ?? []).map((e: string | { name: string }) => (typeof e === "string" ? e : e.name))
const LEFT_013 = { LINKEDIN_USER_AGENT: "connectors-linkedin", WORK_CALENDARS: "connectors-google-workspace" }
const COLLECTIONS_011 = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "fixtures", "core-0.11-collections.json"), "utf8")
).collections
const preset = () => pkgOf("core").dreamteamer.preset ?? {}
const onCandidate =
  !engineMeets("core") || !/^>=0\.49\./.test(pkgOf("core").dreamteamer.engine ?? "")
    ? `a module preset installs on engine 0.49.0 or later; testing ${ENGINE_VERSION}`
    : false

describe("the preset map", () => {
  test("names exactly the seventeen members, each at the version its own package.json carries", () => {
    assert.deepEqual(Object.keys(preset()).sort(), MEMBERS.map(m => `@dreamteamer/${m}`).sort())
    for (const m of MEMBERS)
      assert.equal(
        preset()[`@dreamteamer/${m}`],
        pkgOf(m).version,
        `${m}: the preset pins ${preset()[`@dreamteamer/${m}`]}, the member is ${pkgOf(m).version}`
      )
  })
  test("core declares no source, extension, env, vars, bin, provides or peers — and names its nav fragment", () => {
    const pkg = pkgOf("core")
    for (const k of ["extension", "env", "vars", "provides", "peer_collections", "dependencies"])
      assert.ok(!(k in pkg.dreamteamer), `dreamteamer.${k} is still declared`)
    assert.ok(!("bin" in pkg), "bin is still declared")
    assert.ok(atLeast(pkg.version, "0.13.2"), `core ${pkg.version} is below 0.13.2`)
    assert.equal(pkg.dreamteamer.engine, ">=0.49.0")
    assert.equal(pkg.dreamteamer.nav, "nav.yaml")
    assert.deepEqual([...pkg.files].sort(), ["README.md", "UPDATING.md", "nav.yaml"])
  })
  test("the members declare TRANSCRIPTION_HOME and the three vars; no member declares LINKEDIN_USER_AGENT or WORK_CALENDARS, which the connectors do", () => {
    // a key is declared in package.json or by one of the member's env items, whose id is the key (cr-dt-011, ESI
    // D17): compile writes it into env, or into vars when the item is `reference: true`
    const items = (m: string): { id: string; reference?: boolean }[] => {
      const dir = path.join(ROOT, "modules", m, "env-items")
      return fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .filter(f => f.endsWith(".item.yaml"))
            .map(f => ({
              id: f.replace(/\.item\.yaml$/, ""),
              ...(yaml.load(fs.readFileSync(path.join(dir, f), "utf8")) as { reference?: boolean }),
            }))
        : []
    }
    const keyed = (m: string, reference: boolean) =>
      items(m)
        .filter(i => /^[A-Z][A-Z0-9_]*$/.test(i.id) && Boolean(i.reference) === reference)
        .map(i => i.id)
    const env = new Set(MEMBERS.flatMap(m => [...envNames(m), ...keyed(m, false)]))
    const vars = new Set(MEMBERS.flatMap(m => [...(pkgOf(m).dreamteamer.vars ?? []), ...keyed(m, true)]))
    for (const k of CORE_011.env.filter(k => !(k in LEFT_013))) assert.ok(env.has(k), `no member declares env ${k}`)
    for (const k of CORE_011.vars) assert.ok(vars.has(k), `no member declares var ${k}`)
    for (const [k, connector] of Object.entries(LEFT_013)) {
      assert.deepEqual(
        MEMBERS.filter(m => envNames(m).includes(k)),
        [],
        `a core member still declares ${k}`
      )
      assert.ok(envNames(connector).includes(k), `${connector} does not declare ${k}`)
    }
  })
  test("the tarball ships exactly README.md, UPDATING.md, nav.yaml and package.json", () => {
    assert.deepEqual(packedFiles("core").sort(), ["README.md", "UPDATING.md", "nav.yaml", "package.json"])
  })
  test("nav.yaml is the design's six folders, in order", () => {
    const doc = fs.readFileSync(path.join(ROOT, "modules", "core", "nav.yaml"), "utf8")
    assert.deepEqual(
      [...doc.matchAll(/^ {2}- folder: (.+)$/gm)].map(m => m[1]),
      ["Work", "People", "CRM", "Meetings", "Library", "Activity"]
    )
  })
})

describe("dt install @dreamteamer/core on the candidate", { skip: onCandidate }, () => {
  let root
  test("installs the set: exit 0, all eighteen pinned, core 0.11's collections compiled, listed as a preset", () => {
    const from = packedInto(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-core-")), "core", ...MEMBERS)
    root = virginWorkspace()
    const env = { HOME: fs.mkdtempSync(path.join(os.tmpdir(), "dtm-HOME-")) }
    const r = run(root, ["install", "@dreamteamer/core", "--from", from, "--no-input"], env)
    assert.equal(r.status, 0, `exit ${r.status}\n${r.stderr}\n${r.stdout.slice(-800)}`)
    // --from pins each package as the tarball it came from (`file:…/dreamteamer-<id>-<version>.tgz`); from
    // the registry the pin is the bare version. Either names the version, and node_modules holds it.
    const deps = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).dependencies
    for (const m of ["core", ...MEMBERS]) {
      const v = pkgOf(m).version
      const spec = deps[`@dreamteamer/${m}`]
      assert.ok(
        spec === v || spec?.endsWith(`/dreamteamer-${m}-${v}.tgz`),
        `@dreamteamer/${m} is pinned as ${spec}, not ${v}`
      )
      const installed = JSON.parse(
        fs.readFileSync(path.join(root, "node_modules", "@dreamteamer", m, "package.json"), "utf8")
      ).version
      assert.equal(installed, v, `${m}: node_modules holds ${installed}`)
    }
    const compiled = fs
      .readdirSync(path.join(root, ".dreamteamer", "collections"))
      .filter(f => f.endsWith(".collection.yaml"))
      .map(f => f.replace(/\.collection\.yaml$/, ""))
      .sort()
    // the frozen 0.49 snapshot plus any engine kind added since (env, engine 0.57.0), read off the engine under test
    const engineKinds = fs
      .readdirSync(path.join(ENGINE, "collections"))
      .filter(f => f.endsWith(".collection.yaml"))
      .map(f => f.replace(/\.collection\.yaml$/, ""))
    // the frozen set holds the starter `notes` its engine's init made; an engine whose init makes none has none
    const starter = fs.existsSync(path.join(root, "modules", "default", "collections", "notes.collection.yaml"))
    const frozen = COLLECTIONS_011.filter(c => starter || c !== "notes")
    assert.deepEqual(compiled, [...new Set([...frozen, ...engineKinds])].sort())
    const listed = run(root, ["list", "modules"])
    assert.equal(listed.status, 0, listed.stderr)
    assert.match(listed.stdout, /^core\s+preset · 17 members\b/m)
  })
  test("nav.yaml is written with core's six folders, in order, each holding the rows the fragment names", () => {
    assert.ok(root, "the install case did not run")
    const doc = yaml.load(fs.readFileSync(path.join(root, "nav.yaml"), "utf8"))
    const shipped = yaml.load(fs.readFileSync(path.join(ROOT, "modules", "core", "nav.yaml"), "utf8"))
    assert.deepEqual(
      doc.tree.map(e => e.folder),
      ["Work", "People", "CRM", "Meetings", "Library", "Activity"]
    )
    assert.deepEqual(doc.tree, shipped.tree)
  })
})
