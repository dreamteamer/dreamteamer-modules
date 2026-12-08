# @dreamteamer/connectors-macos

Apple Voice Memos into the `recordings` inbox, on a Mac. `/fetch-voice-memos` copies each memo recorded
since its last run into the first `INBOX_FOLDERS` root's `meeting-recordings/` folder, and
`/process-new-meetings` (`@dreamteamer/meeting-docs`) runs it first, so the pipeline imports, matches and
transcribes a new memo with nobody renaming or sharing a file.

The Voice Memos store is readable only with Full Disk Access. That grant goes to one small helper, built on
your Mac and signed with the hardened runtime, and to nothing else.

## Install

```
dt install @dreamteamer/connectors-macos
```

or, without the engine's installer:

```
npm install @dreamteamer/connectors-macos @dreamteamer/recordings @dreamteamer/meetings @dreamteamer/contacts @dreamteamer/assets @dreamteamer/companies @dreamteamer/users
```

## Setup, once per Mac

1. Install it (above) and `dt compile`. It needs `@dreamteamer/recordings` with `INBOX_FOLDERS` set, and
   Xcode's command-line tools (`xcode-select --install`) for the next step.
2. From the workspace root: `dt setup macos-voice-memos --item voice-memos-helper --allow machine` (or
   `npx dt-voice-memos build`) builds the helper into
   `~/Library/Application Support/dreamteamer/voice-memos-helper/` and signs it with the hardened runtime.
   It is never built over a helper that is there. `npx dt-voice-memos --dry-run` builds it too on a first
   run; until the helper is granted, that run ends by saying that it could not read the store (exit 3), and
   prints its path.
3. Grant Full Disk Access to that one file: System Settings → Privacy & Security → Full Disk Access →
   **+**, press ⌘⇧G, paste the path, and switch it on. Grant it to the helper and never to Terminal, an
   editor, `node` or an agent session.
4. The first copy: `/fetch-voice-memos`, or `/process-new-meetings`, which runs it before it imports the
   inbox. Add `--dry-run` to see what would be copied first.
5. `dt doctor` shows how it stands, under `macos-voice-memos`: each tool, the helper, its hardening, which
   folders are copied, and whether the helper read the store on its last run; `dt list env`
   lists each requirement with its state. `SETUP.md` explains each row.
6. Optional: `VOICE_MEMOS_FOLDER=<a Voice Memos folder>` in the workspace's `.env` narrows the copy to
   that one folder, for the pipeline and for `npx dt-voice-memos` run by hand alike. Without it every
   folder is copied (never Recently Deleted), and the copy's closing line says so. A name that is no
   folder of Voice Memos copies nothing and says so (exit 5), and `dt doctor` shows the folder row blocked.

## If this Mac built the helper with 0.1.x

Versions 0.1.0 and 0.1.1 built the helper without the hardened runtime: a program running as you could
start it with `DYLD_INSERT_LIBRARIES` and have its own code run inside the one process that holds the
grant. From 0.2.0 the copy starts only a hardened helper. Until the four steps below are done it copies
nothing, starts nothing, says why, and exits 4; `/process-new-meetings` goes on with the inbox as it is.

1. `npx dt-voice-memos harden` reports and changes nothing: the helper's path, its sha256, its flags,
   whether it is hardened, and whether it is byte for byte what this package's source builds on this Mac.
2. In a terminal of your own: `npx dt-voice-memos harden --resign`. It prints the same report, says what
   it is about to do, and asks you to type `RESIGN`. Then it signs the helper in place; it never builds,
   moves or replaces it. Without a terminal, or with any other word, it changes nothing. An agent session
   never runs this command.
3. Re-signing makes the helper a new program to macOS, so its grant stops working. Switch its entry off
   and on in System Settings → Privacy & Security → Full Disk Access. Do it right after step 2 (see "What
   the grant exposes").
4. `dt run @dreamteamer/connectors-macos voice-memos-step --dry-run` reads the store through the helper
   and copies nothing. When it exits 0 the grant is back, and `dt doctor` shows the access row as `ready`.

Between steps 2 and 4 `dt doctor` shows the access row as `unverified`: nothing has read the store with
the re-signed helper yet.

## Start over

1. Delete the helper: `rm -r ~/Library/Application\ Support/dreamteamer/voice-memos-helper`.
2. Build it again: `npx dt-voice-memos --dry-run`.
3. Switch its entry off and on in System Settings → Privacy & Security → Full Disk Access. The entry
   still names the path, and the new build is a new program to macOS.

## Take the grant back

Do this before uninstalling the package: uninstalling removes neither the helper nor its entry, and an
entry left behind still grants the file at that path.

1. Delete the helper: `rm -r ~/Library/Application\ Support/dreamteamer/voice-memos-helper`.
2. Remove its entry: System Settings → Privacy & Security → Full Disk Access, select `voice-memos-helper`,
   press **−**.

## How it reads the store

The tool starts the helper (`voice-memos-helper.swift`, about forty lines, no network, no child process)
as a one-shot launchd job, so macOS checks the helper's own grant. The helper copies the store's database
and the recent audio into a staging folder; everything else runs without the grant, against that copy.
Nothing ever writes to the store. The job is removed when the run ends, and the package installs no
background job.

## What the grant exposes

Full Disk Access is granted to one file, the helper, and to nothing else: not a terminal, not an editor,
not `node`, not an agent session. What the grant still allows:

- **Any program running as you can start the helper.** It then gets, in a folder it names, a copy of the
  Voice Memos database and of the audio changed since a moment it names, from every folder, and of files
  named `CloudRecordings.db*`, `*.m4a` and `*.qta` at the top of any folder it names as the store. The
  helper takes its source and its destination as arguments, as it did in 0.1.x; `VOICE_MEMOS_FOLDER` and
  `--folder` are applied after it, by the tool. A link or a folder named like a memo is copied as it is.
- **What the hardened runtime closes** is the wider thing: another program's code running inside the
  helper, where it could read any file on the disk. macOS enforces it only while System Integrity
  Protection is on. On a Mac where it is off, an injected library runs in the hardened helper as in any
  program, and `dt doctor` says so on its `system protection` row, which keeps the unit from reading ready.
- **The grant is tied to the exact program.** A different program at the helper's path is not granted,
  and the grant lasts until you remove the entry.
- **Switching the entry off and on grants whatever file is at the helper's path at that moment.**
  "Hardened" is a flag any program can carry, so neither the tool's check nor `harden --resign` tells
  this package's helper from another program put in its place. Switch the entry only right after a
  command of your own built or re-signed the helper. `npx dt-voice-memos harden` prints the checksum and
  whether it matches a fresh build of this package's source, so you have something to compare.

## Behaviour

- Copies memos started since the last copied day; the first run, the last two days (`--since` reaches back).
- Skips Recently Deleted; `VOICE_MEMOS_FOLDER` or `--folder "<name>"` takes one Voice Memos folder
  (`--folder` wins). The tool reads the setting itself: the process's variable first, then the workspace's
  `.env`. A name that is no folder of the store copies nothing and exits 5.
- Names a file `YYYY-MM-DD HHMM <title>.m4a`; a title already starting with a date is kept as it is.
- A `.qta` memo becomes an `.m4a` holding its stereo track (ffmpeg stream copy, no re-encode).
- Remembers what it copied in `~/.local/state/dreamteamer/voice-memos-copied.tsv`, so a second run copies nothing again.
- A memo still in iCloud and not on this Mac is reported and copied on a later run.
- `/fetch-voice-memos` prints one `voice memos: skipped` line and does nothing off a Mac or where no helper
  is built, and one `voice memos: refused` line (exit 4) where the helper is there and cannot be used.
- After each run it leaves a note for `dt doctor` in `~/.local/state/dreamteamer/voice-memos-last-run.json`:
  the time, the outcome, the helper's checksum and the counts. Never a memo's title.

Exit codes of `dt-voice-memos` and of the step: 0 done, 2 usage, 3 the helper did not read the store,
4 the helper is there and cannot be used, 5 the folder asked for is not a folder of the store.

Environment: `VOICE_MEMOS_FOLDER`, `VOICE_MEMOS_INBOX`, `VOICE_MEMOS_STORE`, `VOICE_MEMOS_STATE`,
`VOICE_MEMOS_HELPER_DIR`, `VOICE_MEMOS_VIA_HELPER`, `DT_WORKSPACE`.

## Not yet

- Automatic intake. Copying happens when a person or the pipeline starts it; the package installs no
  background job and nothing runs by itself.
- A helper that ships prebuilt and reads only the folder you opted in. Today's helper copies the whole
  database and the recent audio, and the folder is chosen after it.
- Matching on the memo's recorded start instant, and recognising a memo imported earlier through the inbox.

## 0.3.0 — Voice Memos requirements are env records; keys read through the engine's layers (cr-dt-011, cr-dt-012)

Needs engine 0.57.0. The Voice Memos requirements are `env` records (cr-dt-011), the helper's Full Disk Access grant among them with the owner as its performer, naming the helper's file and no other program. `build-helper` builds the helper once and never over an existing one. `dt-voice-memos` and the folder setting read their keys through the engine's layered reader (cr-dt-012), the shell, then the workspace's `.env`, then the user file `~/.config/dreamteamer/env`; an empty value counts as unset, and a path whose folder does not exist never reads ready. Details name keys, never values.
