# @dreamteamer/proofs

Behaviour proofs for a [dreamteamer](https://github.com/dreamteamer/dreamteamer) workspace. A proof
runs a skill, command, command-binding or module script and judges what it did. The answer is the
exit code, so a person or a script can rely on it.

```bash
npm install --save-dev @dreamteamer/proofs
npx dreamteamer compile    # the proofs kind, the proofs collection and the proving-artifacts skill arrive
```

`dt` below is the dreamteamer CLI: `npx dreamteamer prove …`.

| verb | what it does |
|---|---|
| `dt prove <proof>` | run one proof: 0 pass · 1 fail · 3 unavailable · 4 no-fixture · 5 a `perform` step is owed an actor · 6 vacuous. Evidence lands in `.dreamteamer/.proofs/<id>.jsonl`, per machine |
| `dt prove <artifact>` · `dt prove --all` | a board over the proofs about one artifact, or all of them; `--strict` makes UNAVAILABLE fatal |
| `dt prove --list [<proof\|artifact>] [--strict]` | runs nothing: availability here and the last verdict per proof |
| `dt prove --list --missing` | the artifacts no proof is about |

A proof with `given.fixture: true` runs in a throwaway checkout under `.worktrees/.tmp-*`, which
this module creates, installs and removes itself. Every other proof runs in the workspace, and a run
whose steps change `data/` FAILS unless `--here` was passed. It needs no other module.

Uninstall it and a workspace still holding `proofs/` folders fails compile on the unknown kind. That
is deliberate: a proof nothing validates is a claim nothing checks.

**What the extension contributes:** the `prove` command, the `proofs` source kind with
`proofs/fixtures/` excluded, an analysis that validates every proof at compile and notes artifacts
with no proof yet, and one orientation sentence. The `proving-artifacts` skill carries the method:
how a proof is written, run and read. Engine `>=0.33.0`. Apache-2.0.

## 0.3.0 — requires.env keys read through the engine's layers (cr-dt-012)

Needs engine 0.57.0. `dt prove` reads a proof's `requires.env` keys through the engine's layered reader (cr-dt-012), the shell, then the workspace's `.env`, then the user file `~/.config/dreamteamer/env`; an empty value counts as unset. The coverage line now counts the engine's own setup commands and bindings, as it already counted its skill.

## 0.1.1 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its descriptor — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.
