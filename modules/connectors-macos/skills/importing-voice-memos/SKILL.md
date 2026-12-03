---
name: importing-voice-memos
description: use on a Mac before /process-new-meetings or /fetch-new-recordings, when running /fetch-voice-memos, or when asked to "get my voice memos", "import the memo I just recorded", "transcribe my Voice Memos" — copies new Apple Voice Memos into the recordings inbox with the voice-memos-step script, and says what a skipped or refused line and exits 3 and 4 mean, and what only a person may do about them.
---

# importing voice memos

## What you are doing

You copy the memos recorded since the last run out of Apple Voice Memos into the recordings inbox. The
pipeline then treats them like any file dropped there: `/fetch-new-recordings` imports, matches and
`/transcribe-recording` transcribes. You never read the Voice Memos store yourself. A small helper with
its own Full Disk Access grant does, and this session never needs one.

The helper is one file on the person's Mac. Building it, granting it and signing it again are theirs to
do. You run the copy, read what it prints, and tell them.

## Do this

1. From the workspace root, `/fetch-voice-memos`, which is:
   `dt run @dreamteamer/connectors-macos voice-memos-step [--dry-run] [--since YYYY-MM-DD] [--folder "<name>"]`.
   With `--dry-run` it lists what it would copy and copies nothing.
2. Read its last lines and its exit code (the table below), and say them in your report.
3. Each memo lands in `<first INBOX_FOLDERS root>/meeting-recordings/` as `YYYY-MM-DD HHMM <title>.m4a`
   (a title that already starts with a date keeps it); a `.qta` memo is stream-copied to `.m4a`.
4. Continue with `/process-new-meetings` (or `/fetch-new-recordings`). Whatever the copy printed, the
   pipeline goes on with the inbox as it is: no line and no exit of this step stops it.

## What it prints, and what to do

| it printed | it means | you |
|---|---|---|
| a `voice memos since …` counts line, **exit 0** | the helper read the store; the memos listed were copied, or would be on a dry run | go on |
| `voice memos: every Voice Memos folder was read …` | no folder was chosen, so every folder was copied | say it once; the person can set `VOICE_MEMOS_FOLDER` in `.env` |
| `voice memos: skipped — not a Mac` | nothing to do here | say it, go on |
| `voice memos: skipped — … not built on this Mac` | the person never set this up | say it; the setup below is theirs |
| `voice memos: refused — … not hardened`, **exit 4** | the helper was built by 0.1.x and is not signed with the hardened runtime; nothing was started | give the person the line; the fix is theirs, in a terminal of their own |
| `voice memos: refused — … not executable`, **exit 4** | the helper lost its execute bit; nothing was started | give the person the `chmod u+x` line it printed |
| `no Voice Memos folder is named "…"`, **exit 5** | `VOICE_MEMOS_FOLDER` or `--folder` names no folder of the store; nothing was copied | say it; the person sets the folder's name as the Voice Memos app shows it, or removes the setting |
| `the helper could not read the Voice Memos store …`, **exit 3** | the helper has no Full Disk Access, or was built or signed since it was granted | give the person the path it printed and the step: add that one file and switch it on, or, if its entry is already listed and on, switch it off and on |
| any other exit | the copy failed | say its message |

A dry run reads the store through the helper too. It copies no memo and writes no record; it leaves one
note outside the workspace, `~/.local/state/dreamteamer/voice-memos-last-run.json`, which is what
`dt doctor` reads. `dt doctor` shows the same picture under `macos-voice-memos`.

## Setup, once per Mac (the person's)

1. Install: `dt install @dreamteamer/connectors-macos`, then `dt compile`. It needs `@dreamteamer/recordings`
   with `INBOX_FOLDERS` set, and Xcode's command-line tools (`xcode-select --install`) for the next step.
2. `npx dt-voice-memos --dry-run` from the workspace root builds the helper, signs it with the hardened
   runtime and prints its path. Until it is granted, the run exits 3.
3. System Settings → Privacy & Security → Full Disk Access → **+**, ⌘⇧G, paste the path, switch it on.
   That one file, and never Terminal, the editor or this session.
4. `/fetch-voice-memos --dry-run`: exit 0 means it works.
5. Optional: `VOICE_MEMOS_FOLDER=<a Voice Memos folder>` in the workspace's `.env`, to copy one folder only.
6. Only on a Mac that built the helper with 0.1.x (`dt doctor` shows `helper hardening` blocked): the
   person runs `npx dt-voice-memos harden` (a report), then, in a terminal of their own,
   `npx dt-voice-memos harden --resign`, switches the helper's Full Disk Access entry off and on, and runs
   `/fetch-voice-memos --dry-run`. The package's README has these steps in full.

## Flags

- `--since YYYY-MM-DD` reaches further back. The first run copies only the last two days on purpose:
  older memos usually came in through the inbox already, and a phone share is never byte-identical, so
  the inbox cannot tell the two copies apart. Ask before reaching back past memos already imported.
- `--folder "<name>"` copies one Voice Memos folder only, and wins over `VOICE_MEMOS_FOLDER`. Recently
  Deleted is never copied.

## Don't

- Never run `npx dt-voice-memos harden --resign`, and never type its word, through a terminal, a
  pseudo-terminal or anything else. It voids the helper's grant until the person switches its entry, and
  that switch grants whatever file is at the helper's path: it is theirs to decide and to do.
- Never rebuild, move, sign, `chmod` or delete the helper. A new build or signature voids the grant.
- Don't grant, or ask for, Full Disk Access to anything but the helper path the tool prints.
- Don't read the Voice Memos store, the privacy database or the helper's folder to find out more: the
  step's lines and `dt doctor` are what there is.
- Don't put a memo's title in a record, a commit message or a report beyond the file it became.
