# Updating @dreamteamer/rnd

One section per release, newest first. Each says what you have to **do** in a workspace that
installs this module; most of the time it is `dt compile`, then `dt check`.

```bash
npx dreamteamer update @dreamteamer/rnd
npx dreamteamer check
```

---

## 0.14.1 — where a build's worktree goes, and when it goes (cr-rnd-004)

Nothing to do but the update above. No collection, field, record or command changes: three skills say more.
`rnd-implement` said "work on a branch or a worktree" and named no place, so a build's worktree landed beside its
repository or in a temp folder and stayed there. It now says a worktree stands inside the repository it belongs to, at
`.worktrees/<name>`, that the repository's own `.gitignore` names `.worktrees/`, and that dependencies are installed in
it before any gate runs. `dt worktree add` cuts one only in the workspace's own repository, on a branch it names
`worktree-<name>`; any other repository uses plain `git worktree add`. `rnd-deploy` gains a step 8, and
`rnd-release`'s stamp step points at it: once the change is deployed its worktree is removed, with
`git worktree remove` (or `dt worktree rm` for one that verb cut, which also deletes its landed branch), never
`--force`. Git deletes every ignored file in a worktree it removes, so a `.env` or a local database made there is
moved out first.

If your repository's `.gitignore` does not name `.worktrees/` yet, add the line before the next build opens one (a
workspace made by `dt init` already has it). Worktrees that already stand elsewhere are not moved for you:
`git worktree move <old path> .worktrees/<name>` moves one, and it needs a fresh install afterwards.

---

## 0.14.0 — a journey names its workflow; a system step names its command (cr-rnd-005)

`rnd/user-journeys` gains `workflow` (a reference to `workflows`, which stays an optional peer) and `steps[].command` (a reference to `commands`). `steps[].screen` is no longer required on every step: a person step still needs a screen, a system step needs a screen or a command, and only a system step may name a command. No existing record needs a migration, because every step written before this has a screen. In a prototype, a system step with a command and no screen is exported out of scope: the player lists it by its command, and Play skips it. Nothing to do but the update above.

---

## 0.13.0 — a story and a journey name their `user_roles`; a step may carry `branch` (cr-rnd-006)

`rnd/user-stories.personas` and `rnd/user-journeys.personas` are renamed `user_roles` (still many
`rnd/personas`; values unchanged), and `rnd/personas`' generated `user_stories` and `journeys` mirror the new
field. A journey step gains `branch`, an optional label for the decision that leads into it. A step's own
`persona` and the `rnd/personas` collection do not change. The rename is breaking: a story or journey still
carrying `personas` fails `dt check` with `unknown field "personas"`, so every workspace migrates once.

**Route 1 — on 0.12.x, before the update (the engine's own rename):**

1. `npx dreamteamer rename-field rnd/user-stories --name personas --to user_roles --dry-run`, and the same
   for `rnd/user-journeys`. Each lists its records and every source of yours that names the field — a list
   column, a sort, a form section, a template, a view filter, a binding condition (a filter reaching it
   from another collection's view included).
2. Take each listed position out of your sources for now, then `npx dreamteamer compile`. Rename-field on
   0.12.x refuses while one is left: its compile cannot see `user_roles` until the update.
3. `npx dreamteamer rename-field rnd/user-stories --name personas --to user_roles`, then
   `npx dreamteamer rename-field rnd/user-journeys --name personas --to user_roles` (one commit each).
4. `npx dreamteamer update @dreamteamer/rnd` straight away. Between 3 and 4, `dt check` reports
   `unknown field "user_roles"` on every record and a stale `rnd/personas` mirror on every role: both are
   expected, and the mirrors are rebuilt at step 6, not before.
5. Put each position back, spelled `user_roles`, then `npx dreamteamer compile`.
6. `npx dreamteamer relations rebuild rnd/personas`, then `npx dreamteamer check`.

**Route 2 — a workspace already on this release, or whose update refused.** After the update the field is
gone, so rename-field answers `no field "personas"`; and `dt update` itself refuses, restoring 0.12.x,
while a source of yours names `personas` on either collection (its compile fails). Install without
compiling, and let the package's script do the records:

```bash
npm install --save-exact @dreamteamer/rnd@<this version>
node node_modules/@dreamteamer/rnd/dist/bin/migrate-user-roles.js --dry-run   # records, roles and positions
# edit each position it lists (`! <file>: <where> names personas`): rename it to user_roles,
# or delete it where your overlay already declares user_roles
node node_modules/@dreamteamer/rnd/dist/bin/migrate-user-roles.js --write
npx dreamteamer compile
npx dreamteamer relations rebuild rnd/personas
npx dreamteamer check
```

The script finds the records through your workspace's own engine, wherever they are stored, and only
moves the top-level key: the values, comments and line endings stay as written. A record holding both
`personas` and `user_roles` keeps one `user_roles` with every role (its own first). It refuses the whole
write, naming the file, if any record would lose or change anything. It prints
`stories N · journeys M · roles R · merged K · positions P`; a second run prints all zeros. While your
compiled runtime still has `personas` (before the first compile on this release) its positions come from
the engine's own rename walk; after that it matches your sources itself and does not follow a filter that
reaches the field from another collection's view — route 1's dry run does.

**A fresh clone** has no compiled runtime: run `npm ci` and `npx dreamteamer compile` on the rnd it pins
(0.12.x) before installing this one, then take route 1 or 2.

**A workspace that pre-migrated with an overlay** (its overlay added `user_roles`, kept `personas` as
deprecated, and moved the mirrors): after the update, delete from that overlay `user_roles` and `personas`
on both collections, `user_stories` and `journeys` on `rnd/personas`, and a `steps` redefinition whose only
change was `branch`; then `npx dreamteamer compile` and `npx dreamteamer check`. Its records already match,
and the script reports zero.

The prototype export and `migrate-journey-steps` still read a leftover `personas` through 0.13.x; the next
minor drops that fallback.

---

## 0.12.3 — one capped line for engine 0.56.0

The `rnd-agent` agent and the `recording-reviews`, `rnd-design` and `rnd-change-request` skills carry three rules a rules file used to repeat: a product change goes to the R&D manager, every review is the qa-manager's and is logged where its subject lives, and an open question is an open `decisions` record where the workspace's `decisions` takes one. Skill descriptions fit 250. A workspace rules file that repeats these can drop them after the update.

---

## 0.12.1 — no record layers

With engine 0.51.0 every change request is the workspace's own, so the stage check judges every request and the
stage migration reports no layer counts (its `--json` has no `layers` key). The skills drop rule (a): each stage
writes `stage` on the request it moves. Nothing to do but the update above.

---

## 0.12.0 — the code ships as its build

Nothing to do but `npx dreamteamer update @dreamteamer/rnd`. The package's code is TypeScript now and ships as its build, `dist/`; no collection, field, record or command changes. Its bins (`dt-prototype` and the rest) are the same names, now under `dist/bin/`; call them by name or through
`npx dreamteamer run @dreamteamer/rnd <bin>`, never by a path inside the package.

---

## 0.11.1 — the nav migration step names a protocol version npm holds

Nothing to do but `npx dreamteamer update @dreamteamer/rnd`. The nav paragraph of the 0.11.0 section below named a
version of `@dreamteamer/protocol` that was never published, so the command could not run; it now reads
`npx -p @dreamteamer/protocol@0.3 dt-nav migrate`, as `@dreamteamer/core`'s UPDATING says.

## 0.11.0 — rnd stands alone of wikis and notebooklm (CR-dt-008) — engine 0.49.0

**Engine floor 0.49.0.** rnd no longer carries copies of `@dreamteamer/wikis` and `@dreamteamer/notebooklm`:
`compose.json`, `src/`, `SETUP.md`, the `wikis` and `notebooks` collections, the `working-with-wikis`,
`using-notebooklm` and `exporting-to-notebooklm` skills, `/restore-notebook` and `/capture-notebook-sources`,
the `dt notebooklm` verb, the `wikis` and `notebooklm` setup units and the `dt-wiki` and `dt-notebook` bins
left the package, and `dreamteamer.provides` with them. No rnd field points at a notebook or a wiki.

**A workspace that holds `data/notebooks` or `data/wikis` records** (or uses `dt notebooklm`, `npx dt-wiki`,
`npx dt-notebook`) installs the two packages, which now own them — the records, their folders and the
`notebooklm` harness entry stay as they are:

```bash
npx dreamteamer update --engine                                   # dreamteamer 0.49.0 or later
npx dreamteamer update @dreamteamer/rnd
npx dreamteamer install @dreamteamer/notebooklm @dreamteamer/wikis
npx dreamteamer check
```

Until the second install, `dt check` reports those records as records of no collection. A script path under
`node_modules/@dreamteamer/rnd/bin/wikis-wiki.mjs` or `notebooklm-notebook.mjs` reads
`node_modules/@dreamteamer/wikis/bin/wiki.mjs` or `node_modules/@dreamteamer/notebooklm/bin/notebook.mjs`.

**The nav.** `display.nav.order` and `display.nav.section` left every rnd descriptor; `display.nav.icon`
stays. Where a collection sits in the left nav is the workspace's `nav.yaml` (engine 0.49); rnd ships
`nav.yaml`, a fragment the engine merges into it on install — the `rnd` namespace with the lifecycle rows,
then a Product and a Knowledge folder — placing only what the workspace's file does not name yet. A workspace
whose `.vscode/settings.json` sets `dreamteamer.navGroups`, `navOrder` or `navHidden` saves that nav first —
`npx -p @dreamteamer/protocol@0.3 dt-nav migrate` — as `@dreamteamer/core`'s UPDATING 0.12.0 says.

## 0.10.1 — the setup package is gone (CR-dt-007)

Nothing to do but `dt update @dreamteamer/rnd`, then `dt compile`. The composed `using-notebooklm` skill, the README and `extract-frames.mjs` say `dt status` / `dt doctor` where they said `dt-setup`; the root SETUP.md's header too.

## 0.10.0 — on engine 0.47.0: the wikis and notebooklm setup units composed in (CR-dt-006)

Nothing to do but `dt update @dreamteamer/rnd` on dreamteamer 0.47.0 or later, then `dt compile`
(the engine floor is `>=0.47.0`). rnd's extension now contributes the `wikis` and `notebooklm` setup
units beside its checks: `dt status` shows `wikis` (qmd on PATH; `dt setup wikis --allow machine
--allow network` installs it) and `notebooklm` (the vendor CLI and a login marker; the login is the
owner's). `dreamteamer.provides` names the two modules composed in, so installing either beside rnd is
refused with the reason. The `@dreamteamer/setup` board rnd used to feed is gone.

## 0.9.0 — change requests carry a stage, drawn as a board; the R&D nav leads with the lifecycle

`rnd/change-requests` gains `stage`: the gate a request waits on — the verb `dt next` names on it — one of
`design · design-review · acceptance · plan · plan-review · implement · code-review · test · test-review ·
deploy · live-check · done · rejected`, in that order. A new view, `ui-views/rnd-change-requests-board`
(**Board**, under change requests in the nav), draws the requests as kanban columns by `stage`. The
lifecycle writes it — each stage's skill and the review whose approve moves the request, in the same step —
and the editor does not offer it (`display.editable: false`). The list shows it after `status`.

**Do this, in order.**

```bash
npm install @dreamteamer/rnd@latest
npx dreamteamer compile
node node_modules/@dreamteamer/rnd/bin/migrate-change-request-stage.mjs            # the plan, nothing written
node node_modules/@dreamteamer/rnd/bin/migrate-change-request-stage.mjs --write
npx dreamteamer check
```

**The migration** sets `stage` on every change request in the workspace's own root from the gate `dt next`
names on it, through `dt set`. A request with no gate open (an accepted request whose plan was abandoned)
is reported, never guessed — `cannot tell rnd/change-requests/<id>: no gate open … — the record allows
<stages>; set stage by hand` — and that request is the one stage warning `dt check` still shows until a
person sets it. A second run finds nothing. Run before `dt compile`, it refuses: nothing was written.

**`dt check` warns** — never fails — when a request's `stage` is not the gate `dt next` names, or
contradicts its own status, dates (`accepted_on`, `tested_on`, `verified_on`, `deployed_on`) and linked
design and plan, or is empty; each line names the stage to set. It needs the engine's warning channel
(`CHECK_WARNINGS`) and `commandsFor`; on an engine without them the rule is silent.

**Record layers.** A request a layer holds is the layer's own workspace's: the migration counts and names
each layer and writes nothing there (`--root git_modules/<layer>` migrates it in its own workspace once it
is on this rnd), and `dt check` judges a layer's request only when it carries a stage. The lifecycle writes
`stage` only on a request that already carries one or lives in the workspace's own root, and retries a
write without `stage` when the request's home refuses the field. Two things to know:

- A reader still on an older rnd reports `unknown field "stage"` — an engine violation — on every request
  of a layer that has migrated. A layer you work day to day: upgrade it with its readers, so the two
  move together and its requests are on the reader's board.
- Filing into a layer, `rnd-change-request` passes `--stage` only when that layer's requests already carry
  one. A layer that compiles `stage` but holds no request carrying a stage yet gets a new request without
  it; run the migration in that layer and it is filled.

**The list defaults** of `rnd/reviews` (`reviewed_on · name · kind · subject · change_request · status ·
verdict`, newest first) and `rnd/review-findings` (`created · name · review · severity · status ·
category`, oldest first) change. A workspace that set its own columns keeps them.

---

### Also in 0.9.0 — the R&D nav: the lifecycle first, then Product and Knowledge

Presentation only: no field, collection, id or record changes. rnd's descriptors now order the R&D
folder by the lifecycle — change requests, issues, reviews, review findings, products, design docs,
implementation plans, tests, releases — and section the rest: `product` (user journeys, user stories,
screens, prototypes, features, personas, design systems) and `knowledge` (experiments, references,
research docs, draft docs, open questions, notebooks, wikis).

**Do this.**

```bash
npm install @dreamteamer/rnd@0.9.0
npx dreamteamer compile
npx dreamteamer check
```

Nothing to migrate. The Product and Knowledge folders draw INSIDE R&D on the dreamteamer VS Code
extension release that nests a section of namespaced collections under its namespace; an older
extension draws them as two top-level folders beside R&D, with the same rows. `dt web` lists the same
collections in the new order, without folders. A workspace's own `dreamteamer.navOrder` and
`dreamteamer.navHidden` still apply at the top level, and an overlay of a collection's `display.nav`
still wins over rnd's.

---

## 0.8.0 — rnd ships no session bindings

rnd 0.6.0–0.7.0 shipped three session-bindings on change requests — `change-requests--design`,
`change-requests--build`, `change-requests--review`. They restated three of the command bindings
`dt next` already lists, in a second vocabulary, and they are gone: no SESSIONS BOUND block for
`rnd/change-requests` in CLAUDE.md, AGENTS.md or GEMINI.md, no rnd rows in `dt sessions open`, no
"in session by" from an rnd binding in `dt next`, and the rnd-agent and the qa-manager no longer claim a
request with `dt session start`. Core's session-bindings kind and its verbs are unchanged.

**Do this, in order.**

```bash
npm install @dreamteamer/rnd@0.8.0
npx dreamteamer compile
node node_modules/@dreamteamer/rnd/bin/migrate-session-bindings.mjs            # the plan, nothing written
node node_modules/@dreamteamer/rnd/bin/migrate-session-bindings.mjs --write
npx dreamteamer check
```

**Why the migration.** Every `sessions` record started under one of the three names it in `binding`, a
reference to `session-bindings` — ended and abandoned ones included. Once the bindings are gone, skipping
the migration leaves `dt check` failing once per such record:

```
✖ <SESSIONS_FOLDER>/2026/01/2026-01-12--a.session.md
    binding: dangling reference "session-bindings/change-requests--design" — no such record
```

and `dt session end` refusing a running one with the same `binding: dangling reference …` and `nothing
was written`. The migration clears `binding` on those records through `dt set` and keeps the old binding
as the tag `rnd-binding:change-requests-<design|build|review>`; nothing is deleted, and `dt set` fills
`confidence` on a record that lacks it. For a running session it prints either the command that ends it
(`dt session end <id>` for its holder, `--force` for a person) or, when its heartbeat is older than 30
minutes, that the next `dt session` or `dt sessions` verb marks it abandoned and there is nothing to run.
It refuses before `dt compile` (the old bindings are still compiled then), says so when the workspace has
no `SESSIONS_FOLDER` or no core, and a second run finds nothing. A workspace that kept its own binding
under one of the three ids keeps its sessions as they are.

**Two collisions to look for.**

- A workspace that disabled rnd's three by id (`session-bindings/change-requests--design` and so on in
  `dreamteamer.disable`) removes those entries; otherwise compile warns that each
  `dreamteamer.disable entry "session-bindings/change-requests--design" matched nothing`.
- A workspace that wants a claim on change requests writes its own binding under its module's
  `session-bindings/` — core's `managing-sessions` skill shows the file.

---

## 0.7.0 — change requests carry stage tags, drawn as checks

Run `dt compile`, then `dt check`. No record has to change to stay valid.

**The field.** `rnd/change-requests` gains `tags` — the same free-labels field every collection has
(lowercase, hyphenated, optionally `key:value`). Four of its values mean a stage is done: `designed`,
`implemented`, `tested`, `deployed`. The list now shows `created` · `status` · `name` · `tags` ·
`products` · `release`.

**Who sets them.** The four lifecycle skills, when a stage's work is done: `rnd-design` (with
`design_docs`), `rnd-implement` (with the plan `done`), `rnd-test` (in the same `dt set` as
`tested_on` — a `manual` test the request's body names as a person's does not withhold it) and
`rnd-deploy` or `rnd-release`'s stamp step (in the same `dt set` as `deployed_on`). A `dt set` of `tags` replaces
the list, so each skill reads the request's tags first and writes them all back with its own.

**What a surface draws.** The field declares `display.viewer: stage-checks` and, per stage tag, which
`rnd/reviews` belong to it. The VS Code extension's `stage-checks` view (from the release that ships
it) draws one check when a stage is tagged, two when a matching review exists — green when the latest
one approves with no `open` finding, orange when it requested changes, rejected or has an open
finding, neutral while it has no verdict — and the review's `description` on hover. An older
extension draws the tags as chips. Two readings to know:

- The reviews are matched by `subject` through the request's own fields (`design_docs`,
  `implementation_plans`, the request itself), so every review counts, including one written before
  0.6.0 with no `change_request`. The four stages pick the same reviews as the request page's stage
  map: `designed` the design doc's review or the request's own acceptance review, `implemented` a
  `code` or `security` review, `tested` the `test` review, `deployed` the live acceptance review —
  filed after `deployed_on`, which is why the deploy and release skills tag and date the request
  before it is written.
- A request accepted before it was designed (possible before 0.6.0) shows `designed` green on its
  acceptance review alone.

**`dt check` warns** when a request is tagged `deployed` with no `deployed_on`, or has `deployed_on`
with no `deployed` tag — one warning line naming the record's file, attributed to `@dreamteamer/rnd`, exit code unchanged. It needs an engine
with the warning channel (`CHECK_WARNINGS`, engine 0.43.0); on an older engine the
rule says nothing. **Expect the reverse warning on every request you deployed before upgrading**: add
the tag to each, keeping its other tags —

```bash
npx dt get rnd/change-requests/<id>          # read its tags
npx dt set rnd/change-requests/<id> tags=<each existing> tags=deployed
```

**The extension entry moved.** rnd's `dreamteamer.extension` is now `./lib/extension.mjs`, which
activates the composed notebooklm entry (`dt notebooklm`, the NOTEBOOKLM.md harness) and adds the
check. Nothing to do; a workspace that `disable`s nothing sees the same verbs.

---

## 0.6.0 — releases: a product's versions, each listing the changes it ships

A new collection, `rnd/releases`, and a new command, `/rnd:release`. Nothing is removed or renamed and
every record compiles as it is. Three things to do: compile; look for the one id collision below; and
decide, for change requests already verified and waiting to deploy, whether they ship in a release.

```bash
npm install @dreamteamer/rnd@0.6.0
npx dreamteamer compile
npx dreamteamer check
```

**What a release is.** One release of one product: `version` (semver, no `v`), `product`, `package`
when the product ships several packages from one repo on separate version lines, `repo` and `tag`,
`status` (`planned` · `cut` · `published` · `rolled-back`), `cut_on`, `published_on`, `published_to`
(one URL per registry), the notes as its body, and the change requests and issues it ships —
generated from a new `release` field on each. The id is `<product>/<version>`, or
`<product>/<package>/<version>`:

```bash
dt add rnd/releases 0.6.0 --product rnd/products/<p> [--package <short-name>]
dt set rnd/change-requests/<id> release=rnd/releases/<p>/0.6.0   # schedule a change into it
```

**One release per product, package and version.** `dt add` refuses the id twice, and `dt check` now
refuses a release whose id does not name its own product, package and version — a hand-written copy,
or `dt set … version=` on a record, which leaves the id behind — naming both claimants. The check is
rnd's own extension: `compose.json` names it (`extension: ./lib/extension.mjs`), so the package's
`dreamteamer.extension` is that entry, which wraps
the `dt notebooklm` verb and harness unchanged and adds the check. Re-versioning a planned release is two
writes, in this order: `dt set rnd/releases/<id> version=<new>`, then `dt rename rnd/releases/<id>
<product>/<new>` (which moves every `release` pointing at it) — `dt check` flags it between the two.
A cut or published release is never re-versioned.

**A request in a release is deployed by the release.** With `release` set, `dt next` on a verified
request names `/rnd:release`, not `/rnd:deploy`; the release's publish step stamps `deployed_on` with
its `published_on`, and the live acceptance review opens then — never while the release is planned,
cut or rolled back, even with `deployed_on` written by hand. A request with no `release` deploys as
before. The stage map's deploy stage draws `release` beside `deployed_on`.

**`/rnd:release` is a `dt next` answer per step on a release**: plan (planned, no notes — schedule the
changes, write the notes from their bodies), cut (planned, notes written — the repo's release gates
with their exit codes, then a PERSON tags: tagging is publishing, and the rnd-agent stops there),
publish (cut — the registries answer the exact version; `published_on`, `published_to`, and
`deployed_on` on every request carried) — and, once published, a fourth answer while any request it
carries has no `deployed_on` or an issue no `fixed_in`: stamp (the publish step's last half, resumable on its
own); and once rolled back, while it still carries an accepted request or an issue: rollback (move each off
it, clearing `deployed_on` and `fixed_in`) — a request on a rolled-back release answers `/rnd:release` until
it is moved. A cut needs
`repo`, `tag` and `cut_on`; `published` needs `published_on` and `published_to` — a write without
them is refused.

What that does to records you have:

- **A request verified and not yet deployed** answers `/rnd:deploy` as before. To ship it in a release
  instead, set its `release`; it then answers `/rnd:release`.
- **A request already deployed** is untouched: with no `release`, its live review is open as it was.
  Setting `release` on it afterwards closes that review until the release is `published` — file the
  release as published first.
- **Releases already shipped** are filed as `published` records with the date they were cut and
  published (`created` set to the cut, so the newest-first order holds), each request they carried
  given its `release`. Then rebuild the mirrors once and check:
  ```bash
  dt relations rebuild rnd/releases && dt relations rebuild rnd/products && dt check
  ```

**Sessions on the lifecycle, where `@dreamteamer/core` 0.8.0 or later is installed.** rnd ships three
session-bindings on change requests — design (no design doc and no plan yet), build (an approved
plan) and review (built, not yet verified) — each one session at a time, and the rnd-agent and the
qa-manager claim a request with `dt session start` before a stage and end it after. Nothing to do: a
workspace with core gets them at compile; without core the `session-bindings/` folder is in rnd's
`ignore`, so rnd still compiles alone and no binding exists. A workspace that binds change requests
itself disables rnd's three by id (`session-bindings/change-requests--design` and so on).

**Collisions to look for first.** A workspace with its own `rnd/releases` collection, a `release` field
on its change requests or issues, a `releases` field on its products, or its own `rnd-release` skill or
`rnd/release` command now collides with the shipped one — rename or delete its copy before you compile. A workspace that
installed `@dreamteamer/notebooklm` beside rnd was already refused (one verb twice); nothing changes
there.

---

## 0.5.2 — a review after every stage, and every record lists its reviews

Nothing is removed or renamed, and every record compiles as it is. Two things to do — rebuild the new
mirrors, because `dt check` reports a design doc, plan, test, issue or feature whose `reviews` is
stale until you do (`reviews: stale — run: dreamteamer relations rebuild …`), and read what `dt next`
answers on records already in flight before you run the lifecycle again.

**Every review names its change request.** `rnd/reviews` has a new `change_request` field: the
request a review belongs to, whatever it judged — the request itself, its design doc, its plan, its
code, its tests. The request's new `reviews` field is generated from it, so every review of a
request's lifecycle is listed on the request. Design docs, plans, tests, issues and features list
theirs by `subject`, also generated. Fill both on the records you have:

```bash
# each review in a request's lifecycle — including one whose subject IS the request
dt set rnd/reviews/<id> change_request=rnd/change-requests/<request>
# then regenerate the mirrors, once, and check
dt relations rebuild rnd/change-requests
for c in rnd/design-docs rnd/implementation-plans rnd/tests rnd/issues rnd/features; do dt relations rebuild $c; done
dt check
```

`dt set` moves the request's mirror as it writes, so the rebuild is only for the `subject` mirrors
on reviews written before this version.

**A review after every stage.** A change request names exactly one next verb at every stage — the
review when a stage has just ended, the next stage once that review approved:

| stage ends | the review `dt next` names | its `approve` |
|---|---|---|
| design (doc `draft`) | the design doc, kind `design` | doc `active` |
| — (design `active`, request `suggested`) | the request, kind `acceptance` | request `accepted` |
| plan (plan `draft`) | the plan, kind `design` | plan `approved` |
| implement (plan `done`) | the plan, kind `code`, `change_ref` the branch | plan `code_approved_on` |
| test (request `tested_on`) | the request, kind `test` | request `verified_on` |
| deploy (request `deployed_on`) | the request, kind `acceptance` — the live check | request `implemented` |

Three new datetime marks carry it: `code_approved_on` on a plan and `verified_on` (now the
reviewer's) are stamped by the reviewer on `approve`; `tested_on` on a request — or on a plan with no
request — is stamped by the test stage when every covering test passed. `/rnd:implement` now reaches
a request's approved plan from the request.

What that does to a record in flight:

- **A request still `suggested` with no design** answers `/rnd:design`, not `/rnd:review`: the
  acceptance review waits for an active design. **An accepted request with no design and no plan**
  answers `/rnd:design` too — `/rnd:plan` now needs an active design (a change too small for one is
  an issue on the quick path).
- **An accepted request with no design and a plan already** is not sent back to design: `/rnd:design`
  is offered only while the request has no plan, so it answers by its plan's state — `/rnd:implement`,
  the code review, `/rnd:test` — exactly one. Write the design later if you want it on record.
- **A request with a draft design AND a plan** answers by the plan too; the draft design's review is
  on the design doc itself (`dt next rnd/design-docs/<id>`), never a second verb on the request.
- **A plan already `done`** answers `/rnd:review` (the code review) until `code_approved_on` is set.
  If its branch was reviewed before this version, stamp it from that review:
  `dt set rnd/implementation-plans/<id> code_approved_on=<the review's date>` and set the review's
  `change_request`.
- **A request with `verified_on` set** answers `/rnd:deploy` until `deployed_on` is set, then the
  live acceptance review, and nothing once `implemented` — the code review and the test stage are
  never offered again. One verified before this version has no `tested_on`; leave it empty.
- **A request deployed before this version** is `implemented` already (the deploy stage set it) and
  answers nothing. One deployed from now on stays `accepted` until the live acceptance review; a
  `rejected` request with `deployed_on` is offered nothing.
- **A second plan or design beside a dead one** (a plan `abandoned` next to a new `draft`, a design
  `superseded` next to a new `draft`) answers the new record's review: a dead record never counts
  as the stage done. A request whose only plan is `abandoned` answers nothing — give it a new plan
  by hand (`dt add rnd/implementation-plans … --change_request <it>`), the known limit.

**The stage map.** `rnd/change-requests` declares its lifecycle under
`display.record.options.stages`: design · plan · implement · test · deploy, each with the fields that
hold its records, which of the request's reviews belong to it, and the bindings whose states are its
gate. A surface that knows the option draws it on the request's page — an empty stage drawn as empty,
not left out; any other ignores it.

**The R&D module has a page: activity beside counts by status.** rnd now ships ten ui-views — the
page `modules-rnd` (activity beside the counts of change requests, issues, features, tests, reviews,
design docs and implementation plans by status) and the views it nests. Nothing to do beyond
`dt compile`. One collision to look for first: a workspace that authored a view with one of these ids
(`modules-rnd`, `modules-rnd-activity`, `modules-rnd-counts`, `rnd-<collection>-by-status`) in its own
module now fails compile on the duplicate id — delete its copy, or keep it and add the shipped one to
`dreamteamer.disable` (`"ui-views/<id>"`).

## 0.5.1 — change requests read as a list: a short descriptive name, a one-line description, the rest in the body

Nothing breaks: no field was added, removed or renamed, and every record compiles as it is. What
changed is what the descriptor **says** about three fields, and how the collection lists.

**The three sizes.** A change request is read in a list before it is read in full, so its fields
have one size each, never mixed:

| field | size | example |
|---|---|---|
| `name` | a handful of words — what changes, the way a row reads it | `Activity page loads instantly` |
| `description` | one line — what changes, for whom | `The Activity page shows its first 20 entries as each repo answers instead of waiting for every history.` |
| body (`content`) | everything longer: the paragraph, the ask in the source's own words, what is out of scope, what it touches by id, the phases | — |

**The list** shows `created` · `status` · `name` · `products`, newest first (`sort: -created`),
instead of `name` · `description`. A name written as a sentence now overflows its column, which is
the point: the row is where you see that the name is too long.

**`acceptance` on the CLI.** It is a list. Pass one `--acceptance` per entry:

```bash
dt add rnd/change-requests --key activity-first-page --name "Activity page loads instantly" \
  --products rnd/products/editor --description "The Activity page shows its first 20 entries as each repo answers." \
  --acceptance "the first page asks for 20, bounded per repo" \
  --acceptance "the first repo to answer is on screen before the slowest has returned"
```

One flag holding several lines is split on its **commas** — `--acceptance "a, b and c"` becomes
three entries, cut mid-sentence. If a record of yours shows an acceptance list of sentence fragments,
that is what happened; rewrite the list, one entry per piece of evidence.

**Bringing an existing record to shape.** For each change request whose name is a sentence or whose
description is a paragraph:

1. Move the long text into the body under a heading (`## Why`, `## The ask`, `## Out of scope`,
   `## Phases` — whatever it is), keeping the source's own words.
2. Set `description` to one line and `name` to a few words:
   ```bash
   dt set rnd/change-requests/<id> name="<a few words>" description="<one line>"
   ```
3. Re-enter `acceptance` with one `acceptance=` per entry — repeated keys, the way `--acceptance`
   repeats on `add`; a single value is split on its commas, a repeated key keeps them:
   ```bash
   dt set rnd/change-requests/<id> acceptance="the first page asks for 20, bounded per repo" \
     acceptance="the first repo to answer is on screen before the slowest has returned"
   ```
4. `dt check`, then `dt commit rnd/change-requests/<id>`.

The `rnd-change-request` skill writes new records in this shape from now on.

## 0.5.0 and earlier

See the README's release notes (`## 0.5.0 — from 0.4.0`, `## 0.4.0 — from 0.3.0`).
