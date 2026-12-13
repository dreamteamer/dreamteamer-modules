// Held-out cr-rnd-007-h5: an approver role with no holder set, and one whose holder reference is dangling, plan with
// exit 0 and name the role, in the JSON and in the text form.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { dealscreenWorkspace, planJson, cleanupDealscreen } from "./helpers/cr-rnd-007.ts"
import { run } from "../../../tests/helpers/workspace.ts"

after(cleanupDealscreen)

const JOURNEY = "rnd/user-journeys/dealscreen-cre-loan-pre-screen"
const BROKER = path.join("data", "roles", "broker.role.md")
/** The text form's line for step n: the first line after the header that starts with "<n> ". */
const lineOf = (text: string, n: number) => text.split("\n").find(l => l.startsWith(`${n} `)) ?? ""

describe("held-out h5: approver with no holders, and with a dangling holder", () => {
  // every engine run happens in `before`: a describe body that throws reports no failure (Node 25 exits 0)
  let creditName: string
  let json1: ReturnType<typeof planJson>
  let text1: ReturnType<typeof planJson>
  let json2: ReturnType<typeof planJson>
  let text2: ReturnType<typeof planJson>
  before(() => {
    const ws = dealscreenWorkspace()
    const role = run(ws, ["get", "roles/credit-team", "--json"])
    if (role.status !== 0) throw new Error(`dt get roles/credit-team: ${role.stderr}`)
    creditName = JSON.parse(role.stdout).name
    json1 = planJson(ws, [JOURNEY, "--json"])
    text1 = planJson(ws, [JOURNEY])

    const copy = dealscreenWorkspace()
    const f = path.join(copy, BROKER)
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(fs.readFileSync(f, "utf8"))!
    const doc: any = yaml.load(m[1])
    doc.contacts = ["contacts/gone"] // no such record; dt check is not run
    fs.writeFileSync(f, `---\n${yaml.dump(doc, { lineWidth: -1 })}---\n${m[2]}`)
    json2 = planJson(copy, [JOURNEY, "--json"])
    text2 = planJson(copy, [JOURNEY])
  })

  test("1: exit 0; step 4's approver is the credit team with no holders", () => {
    assert.equal(json1.status, 0, json1.err + json1.out)
    assert.deepEqual(json1.json.steps[3].approver, { ref: "roles/credit-team", name: creditName, holders: [] })
  })
  test("1: the text line for step 4 names the role", () => {
    assert.equal(text1.status, 0, text1.err + text1.out)
    assert.ok(lineOf(text1.out, 4).includes(creditName), text1.out)
  })
  test("2: exit 0 with no stack trace; step 2's holder is contacts/gone, named by its ref", () => {
    assert.equal(json2.status, 0, json2.err + json2.out)
    assert.doesNotMatch(json2.err, /\n\s+at /)
    assert.equal(json2.json.steps[1].approver.ref, "roles/broker")
    assert.deepEqual(json2.json.steps[1].approver.holders, [{ ref: "contacts/gone", name: "contacts/gone" }])
  })
  test("2: the text line for step 2 names the broker role and shows contacts/gone", () => {
    assert.equal(text2.status, 0, text2.err + text2.out)
    assert.doesNotMatch(text2.err, /\n\s+at /)
    const line = lineOf(text2.out, 2)
    assert.ok(line.includes("Broker"), text2.out)
    assert.ok(line.includes("contacts/gone"), text2.out)
  })
})
