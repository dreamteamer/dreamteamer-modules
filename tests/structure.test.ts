// THE SHAPE OF EVERY MODULE, pinned: each one self-contained, its references owned or declared.
//
// The engine enforces the same discipline at compile time; it is restated here so a violation names
// the module and the field, rather than surfacing as a compile error in some consumer's workspace.
import { test, describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import {
  ROOT,
  MODULES,
  CORE,
  ALL,
  OWNER,
  moduleIds,
  descriptorsOf,
  mixinsOf,
  targetsOf,
  fieldsOf,
} from "./helpers/descriptors.ts"

const KINDS = new Set([
  "collections",
  "skills",
  "agents",
  "commands",
  "command-bindings",
  "ui-views",
  "mixins",
  "env-setup-items",
])
const NON_SOURCE = new Set(["bin", "src", "lib", "data", "test", "docs", "scripts", "dist", "node_modules"])

const modules = moduleIds()
const pkgOf = m => JSON.parse(fs.readFileSync(path.join(MODULES, m, "package.json"), "utf8"))
/** A dependency is spelled as the full package name; the folder is the name without the scope. */
const folderOf = dep => dep.replace(/^@dreamteamer\//, "")

describe("relations", () => {
  test("the scan sees the whole repo", () => {
    assert.ok(ALL.length >= 50, `expected every collection, saw ${ALL.length}`)
  })

  // A generated far side names the field that owns the relation. That field must exist on the
  // collection the mirror points at, and must point back here — otherwise compile has nothing to
  // stamp from, and the mirror is a column that never fills.
  test("every mirror_of names a field that points back", () => {
    const broken = []
    for (const { file, doc } of ALL) {
      for (const [name, spec] of Object.entries(doc.fields ?? {})) {
        if (!spec?.mirror_of) continue
        for (const target of targetsOf(spec)) {
          const owner = fieldsOf(target).get(spec.mirror_of)
          if (!owner) broken.push(`${file}: ${name} mirrors ${target}.${spec.mirror_of}, which does not exist`)
          else if (!targetsOf(owner).includes(doc.name))
            broken.push(`${file}: ${name} mirrors ${target}.${spec.mirror_of}, which does not point at ${doc.name}`)
        }
      }
    }
    assert.deepEqual(broken, [])
  })
})

for (const m of modules) {
  describe(`module ${m}`, () => {
    const pkg = pkgOf(m)
    const mroot = path.join(MODULES, m)
    const deps = new Set((pkg.dreamteamer?.dependencies ?? []).map(folderOf))
    const peers = new Set(pkg.dreamteamer?.peer_collections ?? [])
    /** May module m point at (or overlay) collection t? */
    const reaches = t => CORE.has(t) || OWNER.get(t) === m || deps.has(OWNER.get(t)) || peers.has(t)

    test("has a manifest the engine can read: name = folder, a description, an engine range", () => {
      assert.equal(
        pkg.name,
        `@dreamteamer/${m}`,
        "the folder is the name without the scope; a disagreement makes dependencies ambiguous"
      )
      assert.ok(
        pkg.dreamteamer && typeof pkg.dreamteamer.description === "string" && pkg.dreamteamer.description.length > 40,
        "dreamteamer.description orients every session"
      )
      assert.ok(pkg.dreamteamer.engine, "declare the engine range the module was compiled against")
    })
    test("carries only source kinds and the folders compile allows at a module root — a module preset carries none", () => {
      // a MODULE PRESET (dreamteamer.preset, engine 0.49) lists modules and ships none: compile refuses one
      // with a kind folder or a modules/ bundle, so it carries no folder at all
      if (pkg.dreamteamer?.preset) {
        const dirs = fs
          .readdirSync(mroot, { withFileTypes: true })
          .filter(e => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
          .map(e => e.name)
        assert.deepEqual(dirs, [], `${m} is a module preset and carries ${dirs.join(", ")}/`)
        return
      }
      for (const e of fs.readdirSync(mroot, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue
        // a folder the module lists in dreamteamer.ignore is not a stray to compile — compile skips it
        const ignored = (pkg.dreamteamer?.ignore ?? []).includes(e.name)
        assert.ok(
          KINDS.has(e.name) || NON_SOURCE.has(e.name) || ignored,
          `${m}/${e.name}/ is neither a source kind, an allowed folder nor in dreamteamer.ignore — compile refuses the module`
        )
      }
    })
    test("every mixin a descriptor names is shipped by the same module", () => {
      const own = mixinsOf(m)
      for (const { file, doc } of descriptorsOf(m))
        for (const mx of doc.mixins ?? []) assert.ok(own.has(mx), `${file}: mixin ${mx} is not shipped by ${m}`)
    })
    test("every reference target is owned, a declared dependency, a declared peer, or core", () => {
      for (const { file, doc } of descriptorsOf(m)) {
        for (const [name, spec] of Object.entries(doc.fields ?? {})) {
          for (const t of targetsOf(spec)) {
            assert.ok(
              reaches(t),
              `${file}: ${name} → ${t} — ${OWNER.has(t) ? `owned by ${OWNER.get(t)}, which ${m} neither depends on nor peers` : "no module here provides it, and it is not a declared peer"}`
            )
          }
        }
      }
    })
    test("an overlay adds to a collection the module depends on or peers, never to one it cannot see", () => {
      for (const { file, doc } of descriptorsOf(m).filter(d => d.doc.overlay)) {
        if (CORE.has(doc.name)) continue // an engine kind (agents) may be overlaid for its nav row
        assert.ok(OWNER.has(doc.name), `${file}: overlays ${doc.name}, which no module here owns`)
        assert.notEqual(
          OWNER.get(doc.name),
          m,
          `${file}: overlays its own collection — put the field in the descriptor`
        )
        assert.ok(
          reaches(doc.name),
          `${file}: overlays ${doc.name} (owned by ${OWNER.get(doc.name)}), which ${m} neither depends on nor peers`
        )
      }
    })
    test("declared dependencies exist in this repo and form no cycle", () => {
      const seen = new Set()
      const trail = []
      const visit = n => {
        assert.ok(
          fs.existsSync(path.join(MODULES, n, "package.json")),
          `${m} depends on ${n}, which this repo does not ship`
        )
        assert.ok(!trail.includes(n), `cyclic dependencies: ${[...trail, n].join(" → ")}`)
        if (seen.has(n)) return
        seen.add(n)
        trail.push(n)
        for (const d of pkgOf(n).dreamteamer.dependencies ?? []) visit(folderOf(d))
        trail.pop()
      }
      for (const d of pkg.dreamteamer.dependencies ?? []) visit(folderOf(d))
    })
    test("a declared peer is a collection some OTHER module provides (a peer nothing provides is a typo)", () => {
      for (const p of pkg.dreamteamer.peer_collections ?? []) {
        const owner = OWNER.get(p)
        assert.ok(
          owner && owner !== m,
          `${m} peers "${p}" — ${owner === m ? "it owns that collection itself" : "nothing in this repo provides it"}`
        )
      }
    })
  })
}

// NOTHING IS COMPOSED (cr-dt-008; rnd/tests dreamteamer-modules/no-composition). core became a module preset
// and rnd stands alone: no package carries another's copies, and no manifest claims to provide another package.
describe("composition, repo-wide", () => {
  test("no module carries compose.json or a provides key", () => {
    const found = modules.filter(
      m => fs.existsSync(path.join(MODULES, m, "compose.json")) || "provides" in (pkgOf(m).dreamteamer ?? {})
    )
    assert.deepEqual(found, [], `still composed: ${found.join(", ")}`)
  })
})

// THE ENGINE WRITES .env (cr-dt-007, D61, D70). The provider kit each setup module carried as a
// byte-identical copy is gone: a unit names an env action and the engine performs it. A file of that name
// coming back is a copy of engine code coming back.
describe("setup units, repo-wide", () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, out)
      else out.push(p)
    }
    return out
  }
  test("no module carries a setup-kit.mjs", () => {
    const found = walk(MODULES)
      .filter(f => path.basename(f) === "setup-kit.mjs")
      .map(f => path.relative(ROOT, f))
    assert.deepEqual(found, [])
  })
  test("a module with a setup unit ships SETUP.md in its files, and its SETUP.md names no module script and no dt-setup", () => {
    let seen = 0
    for (const m of modules) {
      const lib = path.join(MODULES, m, "lib")
      const units = fs.existsSync(lib)
        ? fs
            .readdirSync(lib)
            .filter(
              f =>
                /(-setup\.mjs|Setup\.ts)$/.test(f) &&
                /export const SETUP_UNIT\b/.test(fs.readFileSync(path.join(lib, f), "utf8"))
            )
        : []
      if (!units.length) continue
      seen++
      assert.ok(fs.existsSync(path.join(MODULES, m, "SETUP.md")), `${m} has ${units.join(", ")} but no SETUP.md`)
      assert.ok(pkgOf(m).files.includes("SETUP.md"), `${m}: SETUP.md is not in files — npm would leave it out`)
      const text = fs.readFileSync(path.join(MODULES, m, "SETUP.md"), "utf8")
      // a script is run by name (`dt run @dreamteamer/<id> <script>`); the one named must be one that module declares
      for (const [, id, script] of text.matchAll(/\bdt run @dreamteamer\/([\w-]+) ([\w-]+)/g))
        assert.ok(
          Object.hasOwn(pkgOf(id).dreamteamer?.scripts ?? {}, script),
          `${m}/SETUP.md runs ${id} ${script}, which ${id} does not declare in dreamteamer.scripts`
        )
      assert.doesNotMatch(
        text,
        /node node_modules\/@dreamteamer\/[\w-]+\/bin\//,
        `${m}/SETUP.md runs a module script by path`
      )
      assert.doesNotMatch(text, /dt-setup/, `${m}/SETUP.md still names dt-setup`)
    }
    assert.ok(seen >= 5, `only ${seen} modules carry a setup unit — the scan is broken, not the repo`)
  })
})
