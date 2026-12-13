# @dreamteamer/workflows

A workflow is a chain of commands written down: each step names a command, the records it walks and
whether a person decides before it runs. `/workflow:run <id>` walks one. It records nothing about the
run — the records the commands touch are the progress, so running a workflow again is resuming it.

```bash
npm install @dreamteamer/workflows
npx dreamteamer compile
npx dt-workflows install customer-factory
```

`@dreamteamer/core` is a preset that installs this module among its members, so a workspace on core
already has it. (Through core 0.11 core carried a composed copy, and installing both was refused; from
core 0.12.0 core is a preset of the small modules, so this does not apply.)

## what a workflow is

A `workflows` record, at `data/workflows/<id>.workflow.md`:

```yaml
name: customer factory
status: active                      # draft · active · retired
steps:
  - name: summarize the client calls
    command: commands/summarize-meeting
    collection: collections/meetings
    where: '{"starts":{"_gte":"$from","_lte":"$now"},"company":{"_nempty":true},"summary":{"_empty":true}}'
  - name: suggested engagements     # no command: the set is shown to a person, who acts on it
    collection: collections/meetings
    where: '{"starts":{"_gte":"$from","_lte":"$now"},"company":{"engagements":{"_empty":true}}}'
    stop: for each company here, a new lead or nothing
```

and a body with one `## <n>. <name>` section per step, saying why it is there. (`dt` below is the
dreamteamer CLI, `npx dreamteamer`.) `command` and
`collection` are references, so `dt check` refuses a workflow naming a command or a collection the
workspace does not have; a step with no command must carry a `stop`. `where` is one filter object
exactly as `dt list <collection> --where` takes it; `$today` and `$now` are the engine's tokens, and
`$from` and `$to` are the run's range, which the runner fills in before listing (seven days back to
seven days ahead unless the run names one). There is no run record, no trigger and no cursor: what a
step has done is whatever its command wrote on its records, and the command's binding says what is
left (`dt next`).

## running one

`/workflow:run <workflows/id | rnd/user-journeys/id> [YYYY-MM-DD..YYYY-MM-DD] [--record <collection>/<id>]
[--from-step N] [--dry-run]` loads the `running-workflows` skill, which calls `npx dt-workflows plan` first and
walks what it prints. The runner never computes a set and never edits an invocation. It runs each step's
`run_invocation` as given, waits for a person where the step holds records, writes a `decides` answer with
`dt set` and `dt commit <collection>/<id>`, and re-plans before each step. The report is one line per
step: set, eligible, held, run, and the stop holding the run.

## running from a journey

```
npx dt-workflows plan <workflows/<id> | rnd/user-journeys/<id>> [--range YYYY-MM-DD..YYYY-MM-DD] [--record <ref>] [--from-step N] [--json]
```

`dt-workflows plan` does a run's arithmetic over the CLI only (`dt list`, `dt get`, `dt next --json`) and writes
nothing. For each step it gives the `set` (`dt list --where`, the range filled in), the `eligible` records (the
union of the engine's lists for every binding of the step's command), the `held` ones, the `run` rest, and
`run_invocation`/`held_invocation`, the engine's own invocation strings. A command bound to the collection runs
once, with `/<command> <from>..<to>` when its argument hint takes a range. `--json` is the contract; it exits 1
on a refusal and 2 on a usage error.

Four fields decide what waits for a person:

- **`mode`** on the workflow: `gated` (the default) runs a command step on its eligible records without asking,
  except where the step has a `stop`; `supervised` holds every command step's eligible set for a go. Write a new
  workflow `supervised`, and switch it to `gated` once its stops are trusted.
- **`stop_where`** on a command step with a `stop`: one filter object over the eligible records; only those it
  matches wait, and the command runs on the rest.
- **`decides`** on a step with no command: the enum field the person's answer is written to. A record whose field
  is set has left the step. The step's `where` must not pin the field (`{"<field>":{"_null":true}}` restates "not
  answered yet"); the plan refuses one that does.
- **`approver`** on a stop: a `roles` record. The runner names it and its holders (every reference field of the
  role, each by name) before it asks. It is advisory: an answer is never refused for who gave it. `roles` is a
  peer collection, so the module compiles without the roles module.

Given a journey, the plan reads the workflow it names and aligns the two step by step: the same number of steps,
a system step's command facing the same command, a person step facing a step with a `stop`. Each step then
carries the journey step's `persona`, `story` and `caption`. `--record <collection>/<id>` narrows every step over
that record's collection to the one record, so one case can be walked through its pipeline. Each held record
comes with its `linked` mirrors (on DealScreen, a case's `findings`), so the person sees why it waits.

## shipped workflows

An npm module cannot keep records — `node_modules/` is never committed — and a workflow is the
workspace's own to edit. So a module ships its workflows at `data/workflows/<id>.workflow.md` inside
its package, a folder compile does not read, and `dt-workflows` copies one in:

```bash
npx dt-workflows list                      # every shipped workflow: missing · installed · edited
npx dt-workflows install customer-factory  # refuses if it names a command or collection not compiled here
npx dt-workflows install --all --dry-run
```

`install` never overwrites the workspace's copy unless `--force` is given. Commit what it writes like
any record: `dt commit workflows/<id>`.

- `customer-factory` (this module) — from the week's calls to its leads: calendar, recordings,
  transcripts, summaries of client calls, contacts stamped and new people enriched, selling calls
  critiqued, engagements brought level, companies met with no engagement offered as **suggested
  engagements**, and the coming client calls prepped. All but two of the commands it names are in core:
  "sync the calendar" (`/fetch-meetings`) needs `@dreamteamer/connectors-google-workspace` and
  "enrich the new people" (`/scrape-contact`) needs `@dreamteamer/connectors-linkedin`; without them
  `install` refuses, naming the missing command — install the connector or drop the step from your copy.
- `software-factory` ships with `@dreamteamer/rnd`, whose commands it mostly runs: the same meeting
  intake, then references, change requests, design, review, prototype, plan, build, test and deploy.

## 0.3.2 — an answer is committed with its own message, never reworded (cr-rnd-007 test review)
`/workflow:run` and the running-workflows skill commit a `decides` answer with `dt commit <collection>/<id> -m "<subject>"`,
the subject naming the workflow, the step, the field and the value and the body naming the approver, and never amend or
reword that commit. `dt-workflows plan` is unchanged.

## 0.3.1 — a go naming an id not held is refused whole (cr-rnd-007, held-out h6)
`/workflow:run` and the running-workflows skill refuse the whole answer when a go names any id that is not in the step's
`held`, naming each such id and running nothing for it, the held ids it names included. The partial go through
`dt next --ids` is only for ids all in `held`. `dt-workflows plan` is unchanged.

## 0.3.0 — run a workflow from its journey: mode, conditional stops, decides, approvers (cr-rnd-007)
`dt-workflows plan` walks a workflow or a journey step by step: each step's set is `dt list`'s, eligible is the union of
`dt next` over every binding of the step's command, `stop_where` holds only the records it matches (or every record when the
workflow is `supervised`), and the engine's own invocation strings come back for what runs and what is held. A `decides` field
records a person's answer so the next run moves the record on; an `approver` names the role whose call a stop is (advisory).
The plan refuses, naming the step, a broken filter, an unknown field, a `decides` step that pins its own field, a
non-enum `decides` field, a missing approver role or a command bound at two scopes. `/workflow:run` takes a journey and
`--record` and walks the plan. Engine floor unchanged (`>=0.50.0`).

## 0.1.3 — customer-factory names the connectors two of its steps need (cr-modules-018)

Wording only; nothing to do. From core 0.13.0 the calendar sync and the LinkedIn scraper are not in core: the
customer-factory body and this README say that "sync the calendar" needs `@dreamteamer/connectors-google-workspace`
and "enrich the new people" needs `@dreamteamer/connectors-linkedin`. The steps are unchanged, and an installed copy
keeps working wherever both connectors are installed.

## 0.1.2 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its descriptor — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.
