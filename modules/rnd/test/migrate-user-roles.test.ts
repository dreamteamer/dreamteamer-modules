// migrate-user-roles (cr-rnd-006) — what a fixture can pin: the line-level move of a story's or journey's top-level
// `personas` to `user_roles` (bytes kept, the merge, indented keys untouched), the no-loss check, positions matched as
// fields (never a role-valued filter), and on a real engine workspace: the dry run writes nothing, the write plus
// relations rebuild leaves `dt check` clean with every role unchanged, records are found where the compiled
// descriptor stores them, a second run is all zero, and the engine's own walk lists positions while the field exists.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import yaml from "js-yaml"
import { moveRoles, lossIn, positionsIn, planLine, main } from "../bin/migrate-user-roles.ts"
import { rndWorkspace, seedNorthwind, seedJourneys, settle, put, run, cleanupAll } from "./helpers/rnd-workspace.ts"

after(cleanupAll)
const quiet = () => {
  const out: string[] = []
  return { out, log: (l: string) => out.push(l) }
}
const fmOf = (text: string) => yaml.load(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)![1]) as Record<string, any>

describe("moveRoles — the line-level move", () => {
  test("a block list: only the key token changes, every other byte is kept", () => {
    const text = "---\nkey: a\npersonas:\n  - rnd/personas/x\n  - rnd/personas/y\nname: A\n---\nThe body.\n"
    const r = moveRoles(text)!
    assert.equal(r.text, text.replace("personas:\n", "user_roles:\n"))
    assert.deepEqual(r.roles, ["rnd/personas/x", "rnd/personas/y"])
    assert.equal(r.merged, false)
  })
  test("a flow list, CRLF endings and a comment inside the block are kept as written", () => {
    const flow = "---\nkey: a\npersonas: [rnd/personas/x, rnd/personas/y]\n---\n"
    assert.equal(moveRoles(flow)!.text, flow.replace("personas: [", "user_roles: ["))
    const crlf = "---\r\nkey: a\r\npersonas:\r\n  # the main one\r\n  - rnd/personas/x\r\nname: A\r\n---\r\nbody\r\n"
    assert.equal(moveRoles(crlf)!.text, crlf.replace("personas:\r\n", "user_roles:\r\n"))
  })
  test("a step's persona and an indented personas under another key are never touched", () => {
    const text =
      "---\nkey: j\nsteps:\n  - screen: rnd/screens/s\n    persona: rnd/personas/x\nmeta:\n  personas: 3\npersonas:\n  - rnd/personas/y\n---\n"
    const r = moveRoles(text)!
    assert.equal(r.text, text.replace("\npersonas:\n  - rnd/personas/y", "\nuser_roles:\n  - rnd/personas/y"))
    assert.deepEqual(fmOf(r.text).steps, [{ screen: "rnd/screens/s", persona: "rnd/personas/x" }])
    assert.deepEqual(fmOf(r.text).meta, { personas: 3 })
  })
  test("both keys: one user_roles block, its values first, then each personas value it lacks; merged", () => {
    const text =
      "---\nkey: a\nuser_roles:\n  - rnd/personas/a\npersonas:\n  - rnd/personas/b\n  - rnd/personas/a\n---\n"
    const r = moveRoles(text)!
    assert.equal(r.merged, true)
    assert.deepEqual(r.roles, ["rnd/personas/a", "rnd/personas/b"])
    const fm = fmOf(r.text)
    assert.deepEqual(fm.user_roles, ["rnd/personas/a", "rnd/personas/b"])
    assert.equal(fm.personas, undefined)
    assert.equal(fm.key, "a")
  })
  test("no top-level personas: null", () => {
    assert.equal(moveRoles("---\nkey: a\nuser_roles:\n  - rnd/personas/a\n---\n"), null)
    assert.equal(moveRoles("no front matter\n"), null)
  })
  test("lossIn names a lost role, a leftover personas and a changed key", () => {
    const old = "---\nkey: a\npersonas:\n  - rnd/personas/x\n---\n"
    assert.equal(lossIn(old, moveRoles(old)!.text, false), null)
    assert.match(lossIn(old, "---\nkey: a\nuser_roles: []\n---\n", false)!, /user_roles/)
    assert.match(lossIn(old, old, false)!, /personas is still there/)
    assert.match(lossIn(old, "---\nkey: b\nuser_roles:\n  - rnd/personas/x\n---\n", false)!, /key changed/)
  })
})

describe("positionsIn — field positions, never a role value", () => {
  const P = (doc: unknown) => positionsIn("modules/w/x.yaml", doc).map(p => p.at)
  test("an overlay's columns, sort and group_by naming personas: three positions", () => {
    const at = P({
      name: "rnd/user-stories",
      overlay: true,
      fields: {},
      display: { list: { columns: ["name", "personas"], sort: "-personas", options: { group_by: "personas" } } },
    })
    assert.deepEqual(at.sort(), ["display.list.columns[1]", "display.list.options.group_by", "display.list.sort"])
  })
  test("a view over stories filtering by the personas key is one position; by user_roles with a role value, none", () => {
    assert.deepEqual(P({ collection: "rnd/user-stories", filter: { personas: { _contains: "rnd/personas/x" } } }), [
      "filter.personas",
    ])
    assert.deepEqual(
      P({ collection: "collections/rnd/user-stories", filter: { personas: { _contains: "rnd/personas/x" } } }),
      ["filter.personas"],
      "a view writes its collection as collections/…"
    )
    assert.deepEqual(
      P({ collection: "collections/rnd/user-stories", filter: { user_roles: { _contains: "rnd/personas/x" } } }),
      []
    )
    assert.deepEqual(P({ collection: "collections/rnd/personas", filter: { personas: 1 } }), [], "another collection")
  })
  test("a template naming personas, a fields.personas key and an rnd/personas mirror of it", () => {
    assert.deepEqual(
      P({
        name: "rnd/user-journeys",
        fields: { personas: { type: "rnd/personas" } },
        record_title: "{{ name }} ({{ personas }})",
      }).sort(),
      ["fields.personas", "record_title"]
    )
    assert.deepEqual(
      P({
        name: "rnd/personas",
        fields: {
          journeys: { type: "rnd/user-journeys", mirror_of: "personas" },
          other: { type: "x", mirror_of: "personas" },
        },
      }),
      ["fields.journeys.mirror_of"]
    )
  })
})

// ---- on a real engine workspace -------------------------------------------------------------------------------

const STORY = (k: string) => `data/rnd/user-stories/2026-01-10--${k}.user-story.md`
const JOURNEY = "data/rnd/user-journeys/apply-for-a-grant.user-journey.md"
const hashes = (root: string) => {
  const out: Record<string, string> = {}
  for (const f of fs.readdirSync(path.join(root, "data"), { recursive: true, encoding: "utf8" }))
    if (f.endsWith(".md"))
      out[f] = crypto
        .createHash("sha1")
        .update(fs.readFileSync(path.join(root, "data", f)))
        .digest("hex")
  return out
}
/** A workspace still written the 0.12 way: every story and the journey carry `personas`, one story both keys. */
function legacy() {
  const root = rndWorkspace()
  seedNorthwind(root)
  seedJourneys(root)
  for (const f of [
    STORY("open-the-portal"),
    STORY("submit-an-application"),
    STORY("review-the-application"),
    JOURNEY,
  ]) {
    const p = path.join(root, f)
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("user_roles:\n", "personas:\n"))
  }
  const both = path.join(root, STORY("review-the-application"))
  fs.writeFileSync(
    both,
    fs.readFileSync(both, "utf8").replace("personas:\n", "user_roles:\n  - rnd/personas/applicant\npersonas:\n")
  )
  return root
}
const rolesOf = (root: string, rel: string) => {
  const fm = fmOf(fs.readFileSync(path.join(root, rel), "utf8"))
  return { user_roles: fm.user_roles, personas: fm.personas }
}

describe("on a real engine workspace", () => {
  test("lines 5 and 8: dry run writes nothing; write, relations rebuild, check clean; every role kept; second run zero", async () => {
    const root = legacy()
    const before = hashes(root)
    const was = Object.fromEntries(
      ["open-the-portal", "submit-an-application", "review-the-application"].map(k => [k, rolesOf(root, STORY(k))])
    )
    const dry = quiet()
    assert.equal(await main(["--dry-run", "--root", root], dry.log), 0, dry.out.join("\n"))
    assert.ok(dry.out.includes("stories 3 · journeys 1 · roles 5 · merged 1 · positions 0"), dry.out.join("\n"))
    assert.deepEqual(hashes(root), before, "a dry run writes nothing")

    const w = quiet()
    assert.equal(await main(["--write", "--root", root], w.log), 0, w.out.join("\n"))
    settle(root)
    const c = run(root, ["check"])
    assert.equal(c.status, 0, c.stdout + c.stderr)

    assert.deepEqual(rolesOf(root, STORY("open-the-portal")), {
      user_roles: was["open-the-portal"].personas,
      personas: undefined,
    })
    assert.deepEqual(rolesOf(root, STORY("submit-an-application")), {
      user_roles: was["submit-an-application"].personas,
      personas: undefined,
    })
    assert.deepEqual(rolesOf(root, STORY("review-the-application")).user_roles, [
      "rnd/personas/applicant",
      "rnd/personas/grant-officer",
    ])
    assert.deepEqual(rolesOf(root, JOURNEY).user_roles, ["rnd/personas/applicant"])
    const applicant = JSON.parse(run(root, ["get", "rnd/personas/applicant", "--json"]).stdout)
    assert.equal(applicant.user_stories.length, 3)
    assert.deepEqual(applicant.journeys, ["rnd/user-journeys/apply-for-a-grant"])

    const again = quiet()
    assert.equal(await main(["--dry-run", "--root", root], again.log), 0)
    assert.ok(again.out.includes("stories 0 · journeys 0 · roles 0 · merged 0 · positions 0"), again.out.join("\n"))
  })

  test("records are found where the compiled descriptor stores them, not by a fixed folder", async () => {
    const root = legacy()
    const desc = path.join(root, "modules/rnd/collections/rnd/user-stories.collection.yaml")
    fs.writeFileSync(
      desc,
      fs.readFileSync(desc, "utf8").replace("path: data/rnd/user-stories", "path: data/product/stories")
    )
    const c = run(root, ["compile"])
    assert.equal(c.status, 0, c.stderr + c.stdout)
    fs.mkdirSync(path.join(root, "data/product"), { recursive: true })
    fs.renameSync(path.join(root, "data/rnd/user-stories"), path.join(root, "data/product/stories"))
    const q = quiet()
    assert.equal(await main(["--write", "--root", root], q.log), 0, q.out.join("\n"))
    assert.ok(q.out.includes("stories 3 · journeys 1 · roles 5 · merged 1 · positions 0"), q.out.join("\n"))
    assert.match(
      fs.readFileSync(path.join(root, "data/product/stories/2026-01-10--open-the-portal.user-story.md"), "utf8"),
      /^user_roles:$/m
    )
  })

  test("a workspace with no compiled runtime is refused with the fresh-clone order, and nothing is written", async () => {
    const root = legacy()
    fs.rmSync(path.join(root, ".dreamteamer"), { recursive: true, force: true })
    const before = hashes(root)
    const q = quiet()
    assert.equal(await main(["--write", "--root", root], q.log), 1)
    assert.match(q.out.join("\n"), /no compiled runtime — on a fresh clone run npm ci and npx dreamteamer compile/)
    assert.deepEqual(hashes(root), before)
  })

  test("while the compiled descriptor still has personas, the positions are the engine's own rename walk", async () => {
    const root = legacy()
    // a workspace on 0.12: its rnd's stories still declare personas, and its own view filters by it
    const desc = path.join(root, "modules/rnd/collections/rnd/user-stories.collection.yaml")
    fs.writeFileSync(
      desc,
      fs
        .readFileSync(desc, "utf8")
        .replace("  user_roles:\n", "  personas:\n    type: rnd/personas\n    many: true\n  user_roles:\n")
    )
    put(
      root,
      "modules/rnd/ui-views/stories-by-applicant.ui-view.yaml",
      "route: /rnd/stories-by-applicant\nscope: collection\ncollection: collections/rnd/user-stories\nfilter:\n  personas:\n    _contains: rnd/personas/applicant\ndisplay:\n  nav:\n    title: stories — applicant\n  list:\n    columns:\n      - name\n"
    )
    const c = run(root, ["compile"])
    assert.equal(c.status, 0, c.stderr + c.stdout)
    const q = quiet()
    assert.equal(await main(["--dry-run", "--root", root], q.log), 0, q.out.join("\n"))
    const listed = q.out.filter(l => l.startsWith("! "))
    assert.ok(
      listed.some(l => l.includes("stories-by-applicant.ui-view.yaml")),
      `the engine's walk lists the view's filter:\n${q.out.join("\n")}`
    )
  })
})

test("planLine spells the five counts", () => {
  assert.equal(
    planLine({
      root: "",
      stories: 1,
      journeys: 2,
      roles: 3,
      merged: 4,
      writes: [],
      positions: [{ file: "f", at: "a" }],
      problems: [],
    }),
    "stories 1 · journeys 2 · roles 3 · merged 4 · positions 1"
  )
})
