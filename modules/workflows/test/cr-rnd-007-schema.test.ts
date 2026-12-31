// cr-rnd-007 lines 1 and 7, on the real engine: a workflow may carry `mode`, and a step `stop_where`, `decides` and
// `approver`; `dt check` refuses a `stop_where` without a command and a stop, and a `decides` on a command step, naming
// the workflow file and the step; and the module still compiles alone, with `roles` only a peer collection.
import { test, describe, after, before } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { virginWorkspace, installCopied, compileAndCheck, run, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanup)

const put = (root: string, rel: string, text: string) => {
  const f = path.join(root, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}

const CASES = `name: cases
description: A probe case.
use_when: a test needs a case.
storage:
  path: data/cases
  format: md
ids:
  from: "{{ name | slug }}"
fields:
  name:
    type: string
    required: true
  answer:
    type: string
    enum: [yes, no]
`

const GOOD = {
  name: "probe flow",
  status: "draft",
  mode: "supervised",
  steps: [
    {
      name: "draft",
      command: "commands/probe/draft",
      collection: "collections/cases",
      stop: "Look before it runs on a no",
      stop_where: '{"answer":"no"}',
      approver: "roles/approver",
    },
    {
      name: "answer",
      collection: "collections/cases",
      stop: "Say yes or no",
      decides: "answer",
      approver: "roles/approver",
    },
  ],
}

const workflowText = (doc: any) => `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n## 1. draft\n## 2. answer\n`

/** A workspace with workflows, roles and users copied, a `cases` collection and one bound stub command. */
function probeWorkspace() {
  const ws = virginWorkspace()
  installCopied(ws, ["workflows", "roles", "users"])
  put(
    ws,
    "modules/probe/package.json",
    JSON.stringify({ name: "probe-cases", description: "A probe case collection.", dreamteamer: {} })
  )
  put(ws, "modules/probe/collections/cases.collection.yaml", CASES)
  put(
    ws,
    "modules/probe/commands/probe/draft.command.md",
    "---\nname: probe/draft\ndescription: performs nothing\ndisable-model-invocation: true\n---\nPerforms nothing; stop and say so.\n"
  )
  put(
    ws,
    "modules/probe/command-bindings/probe--draft--cases.command-binding.yaml",
    "command: commands/probe/draft\ncollection: collections/cases\nscope: record\ndescription: draft a case\n"
  )
  put(ws, "data/roles/approver.role.md", "---\nname: Approver\n---\n")
  put(ws, "data/workflows/probe-flow.workflow.md", workflowText(GOOD))
  return ws
}

describe("cr-rnd-007 line 1: mode, stop_where, decides and approver on a workflow, and the two step constraints", () => {
  let ws: string
  before(() => {
    ws = probeWorkspace()
  })

  test("a supervised workflow with a conditional stop and a decides step checks with 0 violations", () => {
    compileAndCheck(ws)
  })

  const bad: [string, (doc: any) => void, RegExp[]][] = [
    [
      "stop_where on a step with no command",
      doc => {
        doc.steps[1].stop_where = '{"answer":"no"}'
      },
      [
        /^    field steps\.1: \{.*\} must have required property 'command'$/m,
        /^    field steps\.1: \{.*\} must match "then" schema$/m,
      ],
    ],
    [
      "stop_where on a command step with no stop",
      doc => {
        delete doc.steps[0].stop
      },
      [
        /^    field steps\.0: \{.*\} must have required property 'stop'$/m,
        /^    field steps\.0: \{.*\} must match "then" schema$/m,
      ],
    ],
    [
      "decides on a command step",
      doc => {
        doc.steps[0].decides = "answer"
      },
      [/^    field steps\.0: \{.*\} must NOT be valid$/m, /^    field steps\.0: \{.*\} must match "then" schema$/m],
    ],
  ]
  for (const [what, edit, lines] of bad) {
    test(`${what}: dt check exits 1 naming the workflow file and the step`, () => {
      const doc = structuredClone(GOOD)
      edit(doc)
      put(ws, "data/workflows/probe-flow.workflow.md", workflowText(doc))
      try {
        const r = run(ws, ["check"])
        assert.equal(r.status, 1, r.stdout + r.stderr)
        const out = r.stdout + r.stderr
        // measured on engine 0.57.0: the file, then one line per failed keyword of the one rule that applies
        assert.match(out, /^✖ data\/workflows\/probe-flow\.workflow\.md$/m)
        for (const line of lines) assert.match(out, line)
        assert.match(out, /^2 violations\. files were NOT modified\.$/m)
      } finally {
        put(ws, "data/workflows/probe-flow.workflow.md", workflowText(GOOD))
      }
    })
  }
})

describe("cr-rnd-007 line 7: the workflows module compiles without the roles module", () => {
  test("a virgin workspace with only workflows copied compiles and checks, and its descriptor carries approver", () => {
    const ws = virginWorkspace()
    installCopied(ws, ["workflows"])
    compileAndCheck(ws)
    const compiled: any = yaml.load(
      fs.readFileSync(path.join(ws, ".dreamteamer", "collections", "workflows.collection.yaml"), "utf8")
    )
    assert.equal(compiled.compiled.fields.steps.fields.approver.type, "roles")
  })
})
