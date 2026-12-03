// WHERE A WORKTREE GOES, AND WHEN IT GOES (cr-rnd-004) — the wording three skills carry.
//
// The defect this exists for: `rnd-implement` said only "Work on a branch or a worktree, never on main". It named no
// place and no removal, so a workspace that ran the lifecycle for a few weeks was left with one folder per change
// beside its repositories and in temp folders (48 in the workspace that reported it), each holding a full checkout
// and its node_modules. The rule is words in a skill, so what a fixture can pin is the words: the place, the ignore
// line, the install before any gate, and the removal as a numbered step of the deploy stage.
import { test, describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"

const RND = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
/** A skill's text on one line, so a sentence wrapped across lines still matches. */
const skill = name => fs.readFileSync(path.join(RND, "skills", name, "SKILL.md"), "utf8").replace(/\s+/g, " ")
const says = (text, wants, where) => {
  for (const w of wants) assert.ok(text.includes(w), `${where} says: ${w}`)
}

describe("rnd-implement: where the build's worktree stands", () => {
  const text = skill("rnd-implement")
  test("inside the repository at .worktrees/<name>, never beside it and never in a temp folder", () => {
    says(
      text,
      [
        "at `.worktrees/<name>`",
        "inside the repository it belongs to",
        "never a folder beside the repository",
        "never a temp folder",
      ],
      "rnd-implement"
    )
    assert.ok(
      !text.includes("Work on a branch or a worktree, never on main."),
      "the sentence that named no place is gone"
    )
    assert.match(text, /never on main/, "and the build still never happens on main")
  })
  test("the repository's own .gitignore names the folder, and a repository that is not yours is asked first", () => {
    says(text, ["own `.gitignore` names `.worktrees/`", "ask its owner before adding the line"], "rnd-implement")
  })
  test("dependencies are installed in the worktree before any gate runs there", () => {
    says(
      text,
      ["Install its dependencies there before any gate runs", "runs the main checkout's `node_modules`"],
      "rnd-implement"
    )
  })
  test("it names the verb where the worktrees module is installed, and points at the removal", () => {
    says(text, ["`dt worktree add --name <name>`", "`@dreamteamer/worktrees`", "`rnd-deploy` step 8"], "rnd-implement")
    // the verb acts on the workspace's own repository and names its own branch: it is not "all of it" for a plan built elsewhere
    says(text, ["in the workspace's own repository", "`worktree-<name>`", "plain `git worktree add`"], "rnd-implement")
    assert.ok(!text.includes("does all of it"), "the module's verb is not offered as a whole substitute")
    assert.match(text, /The worktree stands until the change is deployed/)
  })
})

describe("rnd-deploy: the removal is a numbered step, with a gate", () => {
  const text = skill("rnd-deploy")
  test("a step of its own that removes the worktree in every repository the plan touched", () => {
    assert.match(text, / 8\. \*\*Remove the worktree\.\*\* /, "step 8, named")
    says(
      text,
      [
        "in every repository the plan touched",
        "`git worktree remove .worktrees/<name>`",
        "`dt worktree rm <name>`",
        "never `--force`",
        "`git worktree list` no longer shows it",
      ],
      "rnd-deploy"
    )
  })
  test("what git does not guard is said: a refusal is fixed, and a detached worktree gets a branch first", () => {
    says(
      text,
      ["commit them on the branch", "`git branch <name> <sha>`", "nothing else holds its commits"],
      "rnd-deploy"
    )
  })
  test("git deletes ignored files without asking, and the step says to move them out first", () => {
    says(
      text,
      [
        "Git removes every ignored file in the worktree without asking",
        "is moved out first",
        "Plain git keeps the branch",
      ],
      "rnd-deploy"
    )
    // the module's own verb is for a worktree it cut, and its offer of --force is not taken
    says(
      text,
      ["A worktree cut with `dt worktree add`", "also deletes its landed branch", "whichever message offers it"],
      "rnd-deploy"
    )
  })
  test("the Don't list and Done when both carry it", () => {
    const dont = text.slice(text.indexOf("## Don't"), text.indexOf("## Done when"))
    assert.match(dont, /Don't force a worktree's removal/)
    assert.match(dont, /one that goes may still have held an ignored file/)
    const done = text.slice(text.indexOf("## Done when"))
    assert.match(done, /no worktree of the change is left standing/)
  })
})

describe("rnd-release: a request deployed by a release gives up its worktree at the stamp", () => {
  test("the stamp step names the removal for each request the release carries", () => {
    const text = skill("rnd-release")
    const stamp = text.slice(text.indexOf("5. **Stamp what it carries**"), text.indexOf("6. **Rolled back.**"))
    assert.ok(stamp.length > 0, "the stamp step is there")
    says(stamp, ["its worktree", "`rnd-deploy` step 8", "never forced"], "rnd-release, the stamp step")
  })
})
