---
name: running-workflows
description: Run, write or install a `workflows` record, walking its steps with `dt-workflows plan` and stopping where a person decides. Use on /workflow:run, "run the customer factory", a journey, `npx dt-workflows install`, or a chain repeated by hand.
---

# running-workflows

## What you are doing

You walk one `workflows` record, or the one an `rnd/user-journeys` record names. `npx dt-workflows plan` does the arithmetic: for each step, its record set, which of those its command is ready for (the engine's `dt next`, every binding of the command), which of them wait for a person, which go ahead without asking, and the engine's own invocation strings for each part. You run what it gives, stop where it holds, write the answers a person gives, and never compute a set or edit an invocation. A workflow is a document. Nothing about the run is written anywhere: the records the commands touch and the answers committed are its only trace, so running a workflow again is resuming it.

## Before you start

```bash
dt get workflows/<id>                       # the steps, their sets, stops and approvers; the body says why
npx dt-workflows list                       # the workflows the installed modules ship, and whether each is installed
npx dt-workflows install <id>               # copies a shipped one into data/workflows/ when it is missing
dt check                                    # a step naming a command, collection or role this workspace lacks fails here
npx dt-workflows plan <target> --json       # the walk: set, eligible, held, run and invocations per step; writes nothing
```

`install` refuses when the workflow names a command or a collection the workspace has not compiled, and names the module to install. It never overwrites an installed workflow — the workspace's copy is its own to edit — unless `--force` is given, and `list` says when the shipped one has changed since. Commit an installed workflow like any record: `dt commit workflows/<id>`.

Read every step's command once before running it: each loads its own skill, and that skill, not this one, owns how the step is done.

## Do this

1. **Plan.** Call `npx dt-workflows plan <target> --json` first, where the target is `workflows/<id>` or `rnd/user-journeys/<id>`, passing the range given as `--range <from>..<to>`, and `--record <collection>/<id>` and `--from-step N` when given. Refuse what it refuses, quoting it: a `retired` workflow, a journey that names no workflow or does not align with it step by step, a `stop_where` or `decides` the step's collection cannot hold, an approver role that does not exist, a record that does not exist.
2. **Status.** A `draft` workflow runs only as `--dry-run` unless the person says go. `--dry-run` shows the plan and runs nothing.
3. **What the workflow says.** `mode`: `gated` runs a command step on its eligible records without asking except where the step stops; `supervised` holds every command step's eligible set for a go, as though each had a `stop`. A `stop_where` holds only the eligible records it matches, and the command runs on the rest. A `decides` names the enum field a person's answer is written to, and a record whose field is already set has left the step. An `approver` names the `roles` record whose call a stop is.
4. **Each step, in order**, re-plan before each step (a step changes what the next one lists), then:
   - Run each of its `run_invocation`, as given, without asking, and for a collection step's `invocation` the one string (after a go when `held_once` is true). Empty `run` and nothing held: report the step as `0` and go on.
   - Where it holds records, show each held record's `linked` (the findings or other records that explain the hold) and the line `<stop> — <approver name> (<holders>)`, plus `the journey says <persona>` when the run comes from a journey. The approver is advisory: ask the person to answer as that role, and never refuse an answer.
   - Run its `held_invocation` only after a go for every held record. When a go names any id that is not in `held`, refuse the whole answer, naming each such id, and run nothing for it, not even for the held ids it names; ask again. After a go for some of them, every one in `held`, ask the engine for that part with `dt next <collection> --ids <the named ids> --json` and run each distinct non-null `invocation` of every entry whose `command` is the step's (every binding, not the first).
   - At a `decides` stop, write each answer with `dt set <collection>/<id> <field>=<value>`, one of `decides.choices`, then `dt commit <collection>/<id> -m "<subject>"` with a subject naming the workflow, the step, the field and the value, and a body naming the approver after a blank line in the same message; never amend or reword that commit. When `dt set` refuses naming a field, ask for it and write both in one `dt set`. "Later" writes nothing; the record waits there on the next run.
5. **The report**, one line per step: the set, eligible, held, run, what was left for later, and the stop that is holding the run if one is.

Writing a workflow: one step per command per collection, in the order the records move; a `where` that narrows to the records this workflow cares about (the range, a mirror still empty so a re-run does not redo the work) rather than restating the binding's gate; a `stop` wherever a command reaches outside the workspace, spends money, or needs a human judgement, with `stop_where` when only some records need one; a no-command step with `decides` where a person's answer moves the record on, whose `where` never pins that field (`{"<field>":{"_null":true}}` restates "not answered yet"); an `approver` on every stop; and a body with one `## <n>. <name>` section per step. Write a new one `supervised`, and switch it to `gated` once its stops are trusted.

## Don't

- Don't write a record of the run — no run collection, no progress field, no "last step" on the workflow. Run records and cursors have been tried: they were abandoned mid-run and stopped agreeing with the records, while the fields the commands write cannot disagree with themselves.
- Don't compute a set, an eligible list or a hold yourself, and don't edit an invocation. The plan holds a record back until a person says go; an edited string can run it without one.
- Don't run past a `stop` because the answer looks obvious. The stop is where the workflow says a person decides.
- Don't restate a command's procedure here or in a workflow's body. The command loads its skill; the workflow names the command.
- Don't edit a shipped workflow inside `node_modules/`. Install it, then edit the workspace's copy.

## Done when

Every step has run on everything in its `run`, every held record is answered or left for later and the report says which, or the run is held at a named stop. A re-plan then lists, at each step, only what waits on a person or on a field no step of this workflow writes.
