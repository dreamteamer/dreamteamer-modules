// This repository ignores the folder a change to it is built in (cr-rnd-004): a linked worktree at
// `.worktrees/<name>` of this checkout, the place `@dreamteamer/worktrees` and the rnd skills name. `.claude/` was
// already ignored for the worktrees a harness parks there; `.worktrees/` was not, so the first one opened here showed
// up as untracked, one blanket add away from being committed as an embedded repository.
import { test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")

test(".gitignore names .worktrees/", () => {
  const lines = fs
    .readFileSync(path.join(ROOT, ".gitignore"), "utf8")
    .split("\n")
    .map(l => l.trim())
  assert.ok(lines.includes(".worktrees/"), "the line `.worktrees/` in this repository's own .gitignore")
})
