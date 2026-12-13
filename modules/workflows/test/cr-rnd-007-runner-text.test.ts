// cr-rnd-007 lines 9 and 12 (text): /workflow:run and the running-workflows skill walk `dt-workflows plan` and never
// compute a set or edit an invocation. One assertion per instruction, on both texts; the old "run the invocation
// `dt next` prints" is gone from both, so the only `dt next` a runner calls for an invocation is the partial go's.
import { test, describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import { MODULES } from "../../../tests/helpers/descriptors.ts"

const HERE = path.join(MODULES, "workflows")
const COMMAND = fs.readFileSync(path.join(HERE, "commands", "workflow", "run.command.md"), "utf8")
const SKILL = fs.readFileSync(path.join(HERE, "skills", "running-workflows", "SKILL.md"), "utf8")

const INSTRUCTIONS: [string, RegExp][] = [
  ["calls the plan first, as JSON", /npx dt-workflows plan <target> --json/],
  ["passes the range given as --range", /--range <from>\.\.<to>/],
  ["passes --record when given", /--record <collection>\/<id>/],
  ["passes --from-step when given", /--from-step N/],
  ["refuses what the plan refuses, quoting it", /refuse what it refuses, quoting it/],
  ["runs run_invocation as given, without asking", /run each of its `run_invocation`, as given, without asking/],
  ["runs a collection step's invocation", /a collection step's `invocation`/],
  [
    "runs held_invocation only after a go for every held record",
    /`held_invocation` only after a go for every held record/,
  ],
  [
    "a partial go asks the engine for the named ids, every binding",
    /`dt next <collection> --ids <the named ids> --json`.*every entry whose `command` is the step's \(every binding, not the first\)/s,
  ],
  ["runs each distinct non-null invocation of a partial go", /each distinct non-null `invocation`/],
  [
    "a go naming any id not in held is refused whole, nothing run",
    /when a go names any id that is not in `held`, refuse the whole answer, naming each such id, and run nothing for it, not even for the held ids it names/,
  ],
  ["writes a decides answer with dt set", /`dt set <collection>\/<id> <field>=<value>`/],
  ["the answer is one of decides.choices", /one of `decides\.choices`/],
  // test review finding commit-instruction-omits-the-message-flag: a bare `dt commit` composes the engine's own subject,
  // and a runner once reworded its commit with git to reach line 12's
  ["commits the answer by id, with its message", /`dt commit <collection>\/<id> -m "<subject>"`/],
  ["never amends or rewords the answer's commit", /never amend or reword that commit/],
  [
    "the commit subject and body",
    /subject naming the workflow, the step, the field and the value, and a body naming the approver/,
  ],
  [
    "a refusal naming a field is asked for and written with the answer",
    /refuses naming a field, ask for it and write both in one `dt set`/,
  ],
  ["re-plans before each step", /re-plan before each step/],
  ["shows each held record's linked", /each held record's `linked`/],
  ["names the approver and holders", /`<stop> — <approver name> \(<holders>\)`/],
  ["adds the journey's persona", /`the journey says <persona>`/],
  ["the approver is advisory", /the approver is advisory/],
  [
    "a draft workflow runs only as --dry-run without a go",
    /a `draft` workflow runs only as `--dry-run` unless the person says go/,
  ],
]

for (const [file, text] of [
  ["commands/workflow/run.command.md", COMMAND],
  ["skills/running-workflows/SKILL.md", SKILL],
] as [string, string][])
  describe(`cr-rnd-007 line 12 (text): ${file} walks dt-workflows plan`, () => {
    for (const [what, re] of INSTRUCTIONS)
      test(what, () => {
        assert.match(text, new RegExp(re.source, `${re.flags}i`)) // a sentence may start with it
      })
    test("no line tells the runner to run the invocation dt next prints for a step", () => {
      assert.doesNotMatch(text, /run the invocation `dt next` prints/)
      // every sentence that runs an invocation from `dt next` is the partial go's
      for (const sentence of text.split(/(?<=[.;:])\s+/))
        if (/dt next/.test(sentence) && /\binvocation/.test(sentence) && /\brun\b/.test(sentence))
          assert.match(sentence, /a go for (only )?some/, sentence)
    })
    // issue 2026-12-13 (held-out h6): a go for refer and clean at step 7 ran refer's invocation and dropped clean.
    // The whole-answer refusal comes before the partial go, and the partial go is only for ids all in held.
    test("a go naming an id outside held is refused before any partial go runs", () => {
      const refusal = text.search(/refuse the whole answer/i)
      const partial = text.search(/`dt next <collection> --ids <the named ids> --json`/)
      assert.ok(refusal >= 0 && partial >= 0 && refusal < partial, `refusal at ${refusal}, partial go at ${partial}`)
      assert.match(text, /after a go for some of them, every one in `held`, ask the engine/i)
    })
  })

describe("cr-rnd-007 line 9: the skill teaches slice 3", () => {
  const lines = SKILL.split("\n")
  const section = (h: string) => {
    const i = lines.indexOf(h)
    const j = lines.findIndex((l, k) => k > i && l.startsWith("## "))
    return lines.slice(i, j < 0 ? undefined : j).join("\n")
  }
  const doThis = section("## Do this")
  test("under 120 lines", () => {
    assert.ok(lines.length < 120, `${lines.length} lines`)
  })
  for (const word of ["`mode`", "`stop_where`", "`decides`", "`approver`", "rnd/user-journeys"])
    test(`"Do this" names ${word}`, () => {
      assert.ok(doThis.includes(word), word)
    })
  test('"Do this" says what mode, stop_where and decides mean, one sentence each', () => {
    assert.match(doThis, /`mode`: `gated` runs .*; `supervised` holds every command step's eligible set/)
    assert.match(doThis, /`stop_where` holds only the eligible records it matches/)
    assert.match(doThis, /`decides` names the enum field a person's answer is written to/)
  })
  test("writing a workflow: a new one starts supervised", () => {
    assert.match(doThis, /Writing a workflow:.*write a new one `supervised`/is)
  })
})
