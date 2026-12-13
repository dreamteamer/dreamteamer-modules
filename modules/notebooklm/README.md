# @dreamteamer/notebooklm

NotebookLM for a [dreamteamer](https://github.com/dreamteamer/dreamteamer) workspace. `npx dreamteamer notebooklm`
renders the workspace as a bounded set of sources and, given a notebook, syncs them; the `notebooklm`
harness keeps `NOTEBOOKLM.md`'s configuration block current on every compile; and a `notebooks` record
is the spec a notebook is restored from — its ordered sources, its chat settings, and the id and login
of its live copy.

```bash
npm install @dreamteamer/notebooklm
npx dreamteamer compile
npx dreamteamer notebooklm --help      # export the workspace
npx dt-notebook restore <id>           # rebuild a NotebookLM notebook from its record
npx dt-notebook capture <id>           # write a record from a notebook that already exists
npx dt-notebook persona <id>           # apply NOTEBOOKLM.md's persona in one safe call
```

Add `notebooklm` to `dreamteamer.harnesses` in `package.json` for the harness. Engine `>=0.47.0`.

## setup

Rendering the sources locally and writing a `notebooks` record need nothing. Syncing and the three
`dt-notebook` verbs need the vendor's `notebooklm` CLI (`uv tool install "notebooklm-py[browser]"`) and one
Google login, which is yours to perform (`notebooklm login`). The module's setup unit reports both:
`npx dreamteamer status` reads `blocked` until the CLI is on PATH, then `configured` with the login
unverified, because nothing local can prove a login — and names the login browser `missing` until the
CLI's `[browser]` extra and a Chromium are installed (`dt setup notebooklm --allow machine --allow network`). [SETUP.md](SETUP.md) has the details, and the
`using-notebooklm` skill the rules a session follows.

| alone | with others |
|---|---|
| the export, the harness, `notebooks` records and the three verbs | **wikis** is the local corpus a notebook points at (`notebooks.wikis`), and `wiki pull` mirrors a live notebook's sources into one · **companies** lets a client corpus say whose it is |

**What never travels:** collections marked `sensitive: true`, fields marked `sensitive: true`, and
references to records that were withheld. Prose inside a record is not scanned; keep secrets out of it.

**A page travels as text.** A field drawn as a page (`display.viewer: html`, or a field of type `html`)
is exported as the text a reader gets from it: headings and paragraphs as lines, a list item as
`- item`, a table row as its cells joined by ` | `, a link as `text (address)`, a picture as its alt
text in square brackets. The text sits in a block of its own under the field's title, after the
record's fields and body, and the field is not in the list of fields. A line of the text that starts
with one to four `#` gets more of them (three more, six at most), so it reads as a heading below the
block and never as the record's or another record's. Comments, scripts and styles are dropped; no
markup is sent. Marked `sensitive: true`, such a field is left out like any other.

## what a descriptor cannot say

**`account` is a string, not a reference.** This package ships no accounts collection, and a
reference nobody provides does not compile. The fact is kept as an address or a label; a workspace
with an accounts collection re-types the field in an overlay.

**The vendor skill is a dependency, and it is installed by the vendor.** `notebooklm skill install`
writes `~/.claude/skills/notebooklm/SKILL.md`; `using-notebooklm` here defers to it for every flag
and adds only this workspace's rules. Editing the vendor copy is how it drifts on the next upgrade.

**The record is a spec, and `chat` is write-only by nature.** `sources` and `chat` are what
`restore` plays against a fresh notebook; `capture` can fill `sources` from the live list but never
`chat`, because NotebookLM exposes no read of the persona and a bare `configure` clears it. So the
persona lives on the record (or in `persona_file`) and flows one way. A
`file` source is a `${env:FILES_FOLDER}/…` template: the record never carries a machine path.

**Which adapter answers is DERIVED, not defaulted.** `notebooks.adapter` has no default: a record with
a `notebook_id` is served upstream, one without is served by its wikis. The field exists only to
override that, needed exactly once, when a notebook restored upstream should stop being answered
from there.

**Tests** run `test/*.test.mjs` against the engine in the repo's devDependencies, or the checkout
`DT_ENGINE_DIR` names. No test reaches the real `notebooklm` CLI: every spawn runs with a PATH whose
only `notebooklm` is a stub.

## 0.4.3 — the login browser is checked, and installed on your allow (cr-modules-028)

Nothing to do but `dt update @dreamteamer/notebooklm`. `dt doctor` gains a **login browser** row: a CLI installed
without its `[browser]` extra, or with no finished Chromium for its Playwright, now reads `missing` with the fix,
instead of failing only at `notebooklm login`. `dt setup notebooklm --allow machine --allow network` installs what is
missing. Every "not on PATH" message names `uv tool install "notebooklm-py[browser]"`. The Google login row is
unchanged.

## 0.4.0 — an html field is exported as text

Nothing to do but `dt update @dreamteamer/notebooklm`. A field whose `display.viewer` is `html` was
exported as its value, markup and all, on one line of the record's list of fields; it is now exported
as text in a labelled block after the record. A source that holds such a record changes once, so the
next sync replaces it.

## 0.2.2 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its descriptor — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.

## 0.2.1 — the setup package is gone (CR-dt-007)

Nothing to do but `dt update @dreamteamer/notebooklm`, then `dt compile`. The `using-notebooklm` skill says `dt status` / `dt doctor` where it named the removed setup package.

## 0.2.0 — on engine 0.47.0 (CLI-first module lifecycle, CR-dt-006)

Nothing to do but `dt compile` after `dt update @dreamteamer/notebooklm` on dreamteamer 0.47.0 or later (the engine floor is `>=0.47.0`). New: the `notebooklm` setup unit (`dt setup notebooklm`): the vendor CLI and a login marker.
