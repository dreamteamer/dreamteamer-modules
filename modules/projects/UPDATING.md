# Updating @dreamteamer/projects

One section per release, newest first. Each says what you have to **do** in a workspace that
installs this module; most of the time it is `dt compile`, then `dt check`.

```bash
npm install @dreamteamer/projects@latest
npx dreamteamer compile
npx dreamteamer check
```

---

## 0.5.2 — one capped line for engine 0.56.0

The `decisions` collection's `decision` field says it is the decision log: an answer given and each call made on someone's behalf is one record, searched before deciding. A workspace rules file that repeats this can drop the line after the update.

---

## 0.5.0 — the code ships as its build

Nothing to do but `npx dreamteamer update @dreamteamer/projects`. The package's code is TypeScript now and ships as its build, `dist/`; no collection, field, record or command changes.

## 0.4.3 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its four descriptors — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.

## 0.4.2 — the setup package is gone (CR-dt-007)

Nothing to do but `dt update @dreamteamer/projects`. The README names the line that chains the plan guard into `npm run check`, where it said `npx dt-setup setup` offers to.

## 0.4.1 — it says it needs users 0.2.0

Nothing changes in what projects ships. Its package.json now floors its dependency in npm's own
`peerDependencies`: `"@dreamteamer/users": ">=0.2.0"`. The half-upgrade 0.4.0 warned about below —
projects 0.4 beside users 0.1.x, where compile passed and `teams` quietly left the workspace — is
refused instead:

- **by npm:** `npm install @dreamteamer/projects@^0.4.1` beside users 0.1.x stops with `ERESOLVE`
  and `peer @dreamteamer/users@">=0.2.0"`, and nothing in `node_modules` changes;
- **by `dt compile`**, on engine 0.42.0 or later, on every channel — a `dt-setup link` clone, a copy
  under `modules/`, an install that went around npm's check: `module "@dreamteamer/projects" 0.4.1
  needs "@dreamteamer/users" >=0.2.0 (its peerDependencies) — this workspace has 0.1.1, …` and the
  fix. Compile fails closed, so the workspace keeps its previous runtime until users is upgraded.

```bash
npm install @dreamteamer/users@^0.2.1 @dreamteamer/projects@^0.4.1
npx dreamteamer compile
npx dreamteamer check
```

## 0.4.0 — teams moved to @dreamteamer/users

`teams` is no longer shipped here: the collection, and the `teams` and `led_teams` mirrors on users,
are `@dreamteamer/users` 0.2.0's. What projects keeps is `projects.teams` (a project is staffed with
teams, unchanged) and the one field a team gains from the plan, the generated `teams.projects`,
declared here as an overlay of teams. `teams` is now in projects' `peer_collections`. No field was
added, removed or renamed, and no record moves.

**You now need users 0.2.0 for teams.** projects has always depended on `@dreamteamer/users` —
compile refuses projects without it — but the teams collection now comes from users, not from here.
Upgrade both at once:

```bash
npm install @dreamteamer/users@^0.2.0 @dreamteamer/projects@^0.4.0
npx dreamteamer compile
npx dreamteamer check
```

- projects 0.4.0 beside users 0.1.x: compile passes, but no module provides `teams` — the
  collection is gone from the workspace, and `dt check` reports
  `peer collection "teams" is declared but not installed` and `unknown field "teams"` /
  `"led_teams"` on every user in a team. Install users 0.2.0.
- users 0.2.0 beside projects 0.3.x: compile refuses, `name collision on collection "teams"`.
  Install projects 0.4.0.

On `@dreamteamer/core` there was nothing to do: core 0.7.0 composed both. From core 0.12.0 core is a
preset of the small modules; this does not apply.

**An overlay of yours.** An overlay of `teams` is a descriptor with `name: teams` and `overlay: true`
(compile refuses an `extends:` key); it adds to whichever installed module owns `teams`, now users.
Declare `@dreamteamer/users` as your module's dependency in place of `@dreamteamer/projects`.

## 0.3.1 and earlier

No upgrade notes.
