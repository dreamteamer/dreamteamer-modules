# @dreamteamer/perspective

Reads a person's own past work — git history, coding-agent sessions, tickets, mail, documents — and
builds the operating model it actually runs on: what they do, decide and keep re-finding, and what the
workspace should keep for them. It asks before it concludes. What it FINDS lives in the
`perspective` namespace, apart from what anyone WROTE, each record pointing at the one it thinks it matches.

```bash
npm install @dreamteamer/perspective
npx dreamteamer compile
```

Start with `/run-retrospective`; the `running-retrospectives` skill carries the thirteen stages. Every
source is optional and a run says which it could not reach. Chain the record guard into
`npm run check` — add it to the `check` script:
`npx dreamteamer run @dreamteamer/perspective check-records`.

## setup

Optional, and one input: an Asana personal access token, so tickets can be read, kept as `ASANA_PAT`. The
token is declared a secret, so it is never on a command line: a person types it in a terminal, where it is
asked for and never echoed. `dt env set` keeps it in the user file, which every workspace on this computer
reads; `dt setup perspective`, run in a terminal, asks for it and has the engine write it into this
workspace's `.env`. The value is never shown or committed, and a token one of those files already holds is
never copied into the other.

```bash
npx dreamteamer env set ASANA_PAT
```

Without it tickets stay out of the perspective and everything else runs.
[SETUP.md](SETUP.md) says what the unit's status line means.

## 0.6.0 — ASANA_PAT is a secret, set with dt env set (cr-dt-012)

Needs engine 0.57.0. `ASANA_PAT` is declared `secret: true`: set it with `dt env set ASANA_PAT`, typed at a hidden prompt, never `--input`. The perspective reads it through the engine's layered reader (cr-dt-012), the shell, then the workspace's `.env`, then the user file `~/.config/dreamteamer/env`, and never copies it between files.

## 0.4.1 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its twenty-three descriptors — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.

## 0.4.0 — on engine 0.48.0: the engine writes `.env` (CR-dt-007)

Nothing to do but `dt update @dreamteamer/perspective` on dreamteamer 0.48.0 or later, then `dt compile`; nothing a
workspace's records do changes. `ASANA_PAT` is now an env action the engine writes into `.env`; the module carries no copy of the setup kit and no `apply`.

## 0.3.0 — on engine 0.47.0 (CLI-first module lifecycle, CR-dt-006)

Nothing to do but `dt compile` after `dt update @dreamteamer/perspective` on dreamteamer 0.47.0 or later (the engine floor is `>=0.47.0`). New: the `perspective` setup unit (`dt setup perspective`): its folders recorded in `.env`.
