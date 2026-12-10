// cr-rnd-006 on a real engine workspace: a story and a journey name their user roles in `user_roles`, a role lists
// them back through its two generated mirrors, a journey step may carry `branch`, and a top-level `personas` on a
// story or a journey is an unknown field while a step's own `persona` stays valid.
import { test, describe, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { rndWorkspace, seedNorthwind, seedJourneys, settle, put, run, cleanupAll } from "./helpers/rnd-workspace.ts"

after(cleanupAll)
const STORY = (k: string) => `data/rnd/user-stories/2026-01-10--${k}.user-story.md`
const JOURNEY = "data/rnd/user-journeys/apply-for-a-grant.user-journey.md"
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), "utf8")

function seeded() {
  const root = rndWorkspace()
  seedNorthwind(root)
  seedJourneys(root)
  settle(root)
  return root
}

describe("cr-rnd-006 — user_roles, the role mirrors and a step's branch on the engine", () => {
  test("line 2: a role lists the stories that target it and the journeys it takes", () => {
    const root = seeded()
    const c = run(root, ["check"])
    assert.equal(c.status, 0, c.stdout + c.stderr)
    const role = (id: string) => JSON.parse(run(root, ["get", `rnd/personas/${id}`, "--json"]).stdout)
    const applicant = role("applicant")
    assert.deepEqual([...applicant.user_stories].sort(), [
      "rnd/user-stories/2026-01-10--open-the-portal",
      "rnd/user-stories/2026-01-10--submit-an-application",
    ])
    assert.deepEqual(applicant.journeys, ["rnd/user-journeys/apply-for-a-grant"])
    const officer = role("grant-officer")
    assert.deepEqual(officer.user_stories, ["rnd/user-stories/2026-01-10--review-the-application"])
    assert.equal(officer.journeys ?? undefined, undefined, "no journey names the officer in user_roles")
  })

  test("line 3: a step with branch and a step without one both pass dt check", () => {
    const root = seeded()
    put(
      root,
      JOURNEY,
      read(root, JOURNEY).replace(
        "  - screen: rnd/screens/gp-apply\n",
        "  - screen: rnd/screens/gp-apply\n    branch: card\n"
      )
    )
    assert.match(read(root, JOURNEY), /branch: card/)
    const c = run(root, ["check"])
    assert.equal(c.status, 0, c.stdout + c.stderr)
    const rows = JSON.parse(run(root, ["list", "rnd/user-journeys", "--json"]).stdout)
    const steps = rows.find((r: any) => r.id === "apply-for-a-grant").steps
    assert.equal(steps[1].branch, "card")
    assert.equal(steps[0].branch, undefined)
  })

  test("line 1, narrowest reading: a top-level personas on a story or a journey is an unknown field", () => {
    const root = seeded()
    put(root, STORY("open-the-portal"), read(root, STORY("open-the-portal")).replace("user_roles:\n", "personas:\n"))
    put(root, JOURNEY, read(root, JOURNEY).replace("user_roles:\n", "personas:\n"))
    const c = run(root, ["check"])
    assert.notEqual(c.status, 0)
    const out = c.stdout + c.stderr
    assert.match(out, /open-the-portal\.user-story\.md[\s\S]*?unknown field "personas"/)
    assert.match(out, /apply-for-a-grant\.user-journey\.md[\s\S]*?unknown field "personas"/)
    assert.doesNotMatch(out, /unknown field "persona"[^s]/, "a step's own persona stays valid")
  })
})
