// THE GENERIC WORKSPACE RULES LIVE IN THE SKILL OR DESCRIPTOR THAT OWNS THEM. A rule every workspace
// using a module needs is written where a session meets it when it does that job — a skill's body,
// an agent's prompt, a field's description — not in each workspace's always-on rules file. This test
// fails when one of those lines is removed.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\s+/g, " ")

const RULES: [string, string, RegExp][] = [
  [
    "the decisions collection is the decision log",
    "modules/projects/collections/decisions.collection.yaml",
    /This collection is the decision log/,
  ],
  [
    "an open question is an open decision (rnd-agent)",
    "modules/rnd/agents/rnd-agent.agent.md",
    /an open `decisions` record \(`status: open`\)/,
  ],
  [
    "an open question is an open decision (recording-reviews)",
    "modules/rnd/skills/recording-reviews/SKILL.md",
    /an open `decisions` record \(`status: open`\)/,
  ],
  [
    "an open question is an open decision (rnd-design)",
    "modules/rnd/skills/rnd-design/SKILL.md",
    /an open `decisions` record \(`status: open`/,
  ],
  [
    "a product change goes to rnd-agent, a review to qa-manager",
    "modules/rnd/skills/rnd-change-request/SKILL.md",
    /run by the `rnd-agent`.*dispatched to the `qa-manager`/,
  ],
  [
    "every session saves a recap and a request carries its Session ID",
    "modules/sessions/skills/managing-sessions/SKILL.md",
    /Every agent session saves a recap.*carries its Session ID/,
  ],
  [
    "every accepted ask becomes a task; tasks move with each commit",
    "modules/tasks/skills/working-with-tasks/SKILL.md",
    /Every ask an agent accepts becomes a task.*on each commit/,
  ],
  [
    "raw_input is verbatim or empty",
    "modules/knowledge/collections/blurbs.collection.yaml",
    /the person's own words, or left empty/,
  ],
  [
    "a goal's status never moves for a display",
    "modules/work/collections/goals.collection.yaml",
    /Never change it to improve a progress display/,
  ],
]

for (const [rule, file, line] of RULES) test(`${rule} — ${file}`, () => assert.match(read(file), line))
