# @dreamteamer/connectors-macos

Apple Voice Memos into the `recordings` inbox, on a Mac. `/fetch-voice-memos` copies the new memos of one
Voice Memos folder into the first `INBOX_FOLDERS` root's `meeting-recordings/` folder, and
`/process-new-meetings` (`@dreamteamer/meeting-docs`) runs it first, so the pipeline imports, matches and
transcribes a new memo with nobody renaming or sharing a file. Optionally, on one Mac per workspace, a small
background agent copies each new memo soon after it is recorded, and the next `/process-new-meetings` on that
Mac files it.

The Voice Memos store is readable only with Full Disk Access. That grant goes to one small helper that ships
built and signed inside this package, and to nothing else. Nothing is built on your Mac.

Every step below that changes something on your Mac is yours, run in a terminal of your own: `setup`, `auto on`,
`auto off`, `uninstall`, their typed words, and the grant in System Settings. An agent session runs
`/fetch-voice-memos` and reads `dt doctor`; it never runs those.

## Install

```
dt install @dreamteamer/connectors-macos
```

or, without the engine's installer:

```
npm install @dreamteamer/connectors-macos @dreamteamer/recordings @dreamteamer/meetings @dreamteamer/contacts @dreamteamer/assets @dreamteamer/companies @dreamteamer/users
```

Then follow "From install to the first copy" below.

## What the grant exposes

Read this before the grant step.

- Full Disk Access goes to one file, `dt-voice-memos-helper`, in a folder of its own under your Application
  Support: not to the agent's app, a terminal, `node` or the package folder. It is the only part of the modules
  family that asks for it, and nothing works without your switching it on.
- Why Full Disk Access: without it macOS refuses the read; with it the read works. A narrower route (a sandboxed
  program reading a folder you pick once) was not tried. This module uses Full Disk Access because its owner
  decided so.
- What keeps the grant narrow is the program: five verbs, two places read (the Voice Memos store, and screenshots
  at the top level of your Desktop), no path taken, writes only inside its own folder, signed so no other code can
  be loaded into it.
- What any program running as you can get through the helper: the titles, dates and lengths of every live memo in
  Voice Memos, and a copy of any of them — memos whose title starts with your personal marker included, whatever
  `VOICE_MEMOS_FOLDER` says. The setting chooses what this package copies; it is not a wall between your
  programs. A person who needs that wall should not install this unit.
- And the screenshots macOS took that sit at the top level of your Desktop, created in the last 14 days, a day at a
  time: nothing in a Desktop subfolder, in Documents, in Pictures or in a Photos library, and no other file. A
  screenshot is known by the mark macOS writes on it, whatever your Mac's language. This release ships that verb
  for the meeting pipeline's next release and does not call it.
- The grant is tied to the exact file. A different file at the same path is not granted. The grant lasts until
  you remove it: `npx dt-voice-memos uninstall` deletes the helper and names the entry to remove.

## The folder

`VOICE_MEMOS_FOLDER` in the workspace's `.env` chooses which Voice Memos folder this package copies, for the
step, the agent, `setup`, `auto status` and `dt doctor` alike:

| value | reads |
|---|---|
| unset, empty, or spaces only | the folder named exactly `Meetings` (the default) |
| `*` | every live memo: every folder, and memos in no folder |
| any other text | the one folder whose name equals it exactly, as the Voice Memos app shows it (letter case counts; spaces around the value are trimmed) |

To copy every folder, write the value in quotes, so a shell that reads the file does not expand it:

```
VOICE_MEMOS_FOLDER="*"
```

Recently Deleted is never read. A folder named `*` in Voice Memos cannot be chosen alone: `*` always means every
folder. A name that is no folder copies nothing and says so (exit 5).

## From install to the first copy

1. Install it, from the workspace root: `dt install @dreamteamer/connectors-macos`, then `dt compile`. It needs
   `@dreamteamer/recordings` with `INBOX_FOLDERS` set in the workspace's `.env`.
2. In a terminal of your own, from the workspace root: `npx dt-voice-memos setup`. It places the helper at
   `~/Library/Application Support/dreamteamer-connectors-macos/helper/dt-voice-memos-helper` and prints its path
   and its sha256. It needs no compiler and changes no `.env`.
3. Compare the sha256 it printed with the one under "The helper" in the package's README at its release tag. Go
   on only when they are equal.
4. Grant Full Disk Access to that one file: System Settings → Privacy & Security → Full Disk Access → **+**,
   press ⌘⇧G, paste the path `setup` printed, open it, and switch its entry on. Grant it to the helper and never
   to Terminal, an editor, `node` or an agent session.
5. Choose the folder: in Voice Memos, create a folder named `Meetings` and move your meetings' memos into it, or
   set `VOICE_MEMOS_FOLDER` in the workspace's `.env` (see "The folder").
6. The first read: `/fetch-voice-memos --dry-run` (or `dt run @dreamteamer/connectors-macos voice-memos-step
   --dry-run`). It reads the store through the helper and copies nothing. Exit 0 means the grant works.
7. The first copy: `/fetch-voice-memos`, or `/process-new-meetings`, which runs it before it imports the inbox.
   The first copy notes the memos already in the folder and leaves them, saying how many;
   `npx dt-voice-memos --since <YYYY-MM-DD>` copies those started on or after that day. Every memo recorded after
   it is copied.
8. `dt doctor` shows how it stands, under `macos-voice-memos`; `SETUP.md` explains each row.

## Switching automatic intake on

Automatic intake is off on every Mac until you switch it on. Only one Mac per workspace holds intake: the file
`voice-memos-intake.json` at the workspace root names it, and you commit and push it like any file of the repo.

1. Choose the one Mac that will hold intake, and do "From install to the first copy" on it, up to the first read
   exiting 0.
2. `git pull` in the workspace, so this Mac sees the intake file as your other Macs left it.
3. In a terminal of your own: `npx dt-voice-memos auto on`, and type `ON` when it asks. `--name <text>` names
   this Mac in the intake file; by default it is the Mac's model and four hex digits.
4. macOS shows a notice that a background item was added. Leave it on: System Settings → General → Login Items
   must keep it allowed in the background.
5. Commit and push the intake file, as `auto on` prints it: `git add voice-memos-intake.json && git commit -m
   "Voice Memos intake on <name>" && git push`.
6. `npx dt-voice-memos auto status` reads `on here` and loaded; `dt doctor`'s `automatic intake` row reads
   `ready`. From now on a memo of the folder reaches this Mac's spool within about five minutes of its last
   change, and the next `/process-new-meetings` on this Mac files it into the inbox.

The agent reads the folder `auto on` recorded. When you change `VOICE_MEMOS_FOLDER` later, the step, `auto
status` and `dt doctor` say that the agent reads another folder; run `npx dt-voice-memos auto on` again, and type
`ON`, to change it. The typed word stops a slip, not a program that means to pass it.

## Switching it off

1. On the Mac that holds intake, in a terminal of your own: `npx dt-voice-memos auto off`. No word is asked: it
   only takes away.
2. Commit and push the intake file, as `auto off` prints it: `git add voice-memos-intake.json && git commit -m
   "Voice Memos intake switched off" && git push`.
3. Run `/process-new-meetings` (or `/fetch-voice-memos`) on this Mac: what the agent copied before it was switched
   off waits in this Mac's spool, and the step files it.

## Moving intake to another Mac

1. On the Mac that holds intake now: `/process-new-meetings`, so its spool is filed.
2. On that Mac, in a terminal of your own: `npx dt-voice-memos auto off`.
3. Commit and push the intake file it changed.
4. On the new Mac: `git pull` in the workspace.
5. On the new Mac: "From install to the first copy", up to the first read exiting 0.
6. On the new Mac, in a terminal of your own: `npx dt-voice-memos auto on`, and type `ON`.
7. On the new Mac: leave the background item on in System Settings → General → Login Items.
8. On the new Mac: commit and push the intake file, as `auto on` prints it.

When the old Mac is gone, lost or wiped, steps 1 to 3 are skipped, and step 5 stops at the grant: while the intake
file names the old Mac, the first read (`--dry-run`) on the new Mac reads nothing and says that intake is held
there. Step 6 is then `npx dt-voice-memos auto on --take-over` with the word `TAKE OVER`: its own read is the first
read, and when that read is refused (the grant is not on yet) it switches nothing on and says so. A memo the old Mac
filed is never copied again. The new Mac's step then says, while any are left, how many memos of the folder from
before intake moved it leaves to the old Mac, by that Mac's intake name and never a title: the old Mac may have filed
them. If the old Mac comes back, it copies nothing once it has pulled and run `/fetch-voice-memos`, which says what
waits in its spool and how to file it; run `npx dt-voice-memos auto off` there. If it is gone,
`npx dt-voice-memos --since <YYYY-MM-DD>` on the new Mac copies those started on or after that day.

## From 0.2.0 (or 0.1.x)

0.2.0 built its own helper on the Mac, `voice-memos-helper`, which takes paths and reads every folder. 0.4.0
retires it, after its own helper works. 0.3.0 built the same helper at the same place and kept the same list, so
every step below that names 0.2.0 holds for a Mac set up with 0.3.0 as well.

1. Upgrade every workspace on this Mac that has the connector to 0.4.0 first (`dt install
   @dreamteamer/connectors-macos`, then `dt compile`, in each). A workspace left on 0.2.0 would build the old
   helper again at its next run.
2. In a terminal of your own: `npx dt-voice-memos setup`. It places the new helper and names the earlier one and
   0.2.0's list of copied memos, each with the setting that pointed there.
3. Compare the sha256 it printed with the one under "The helper" in the package's README at its release tag.
4. Grant Full Disk Access to the new helper, `dt-voice-memos-helper`, as in "From install to the first copy" step
   4.
5. The folder: 0.2.0 read every folder when `VOICE_MEMOS_FOLDER` was unset; 0.4.0 reads `Meetings`. To keep every
   folder, add `VOICE_MEMOS_FOLDER="*"` to the workspace's `.env`.
6. The first read: `/fetch-voice-memos --dry-run`, until it exits 0.
7. The first copy: `/fetch-voice-memos`, not `--dry-run`, once in every workspace on this Mac that has the
   connector. It takes 0.2.0's list in, so nothing 0.2.0 copied is copied again; a dry run takes nothing in, and
   step 9 waits for this run.
8. Remove the earlier helper's entry, `voice-memos-helper`, in System Settings → Privacy & Security → Full Disk
   Access (select it, press **−**).
9. Run `npx dt-voice-memos setup` again, in a terminal of your own, and type `RETIRE` to delete the earlier
   helper, then `FORGET` to delete 0.2.0's list and note, which hold memo titles.
10. `dt doctor`'s `earlier helper` row reads `ready`.

Retire in that order: a person who removes the old entry first and then cannot grant the new helper has no
working copy until they do. `setup` asks `RETIRE` only after the new helper has read the store on this Mac
(`setup --retire-now` asks it anyway). Release 1's `harden --resign` is gone: the helper ships signed.

## Uninstall, and taking the grant back

1. Run `/process-new-meetings` on this Mac, so no copy waits in its spool. `uninstall` refuses while one does;
   `--discard-spool`, with the word `DISCARD`, removes them instead.
2. In a terminal of your own, in the workspace: `npx dt-voice-memos uninstall`, and type `UNINSTALL`. It switches
   this workspace's agent off and removes this workspace's parts. When no other workspace on this Mac uses the
   connector it removes the helper and everything of the package under your home, and asks `RETIRE` and `FORGET`
   for what 0.2.0 left; otherwise it names the workspaces the helper stays for. `--this-mac` removes every
   workspace's parts at once.
3. If this Mac held intake, commit and push `voice-memos-intake.json`.
4. Take the grant back: System Settings → Privacy & Security → Full Disk Access, select `dt-voice-memos-helper`
   (and `voice-memos-helper`, if it is listed), press **−**. The grant lasts until you remove it; `uninstall`
   cannot remove the entry for you.
5. The last step, in the workspace: `npm uninstall @dreamteamer/connectors-macos`, then `dt compile`. The engine
   has no verb that removes a module (`dt install` brings one in; `dt help` lists no uninstall).

## The helper

One universal binary, for Apple Silicon and Intel, signed ad hoc with the hardened runtime and no entitlements,
shipped at `helper/dt-voice-memos-helper` and pinned in `helper/helper.lock.json`:

```
helper 1  sha256 e8daed5308b1c1143bf67c6c5c43590e9d84c95ef8078c926ea4089514d146ba
```

A placed helper equal to the pin is never touched by an update, `dt compile`, `dt doctor`, the step, the agent,
`auto on`, `auto off` or `setup`, so an update that keeps the pin keeps the grant. A placed file that differs is
refused by every run (exit 4), and `dt doctor` says so. `npx dt-voice-memos harden` prints the placed helper's
path, sha256 and signature flags, and whether it equals the pin; it changes nothing.

To check the binary against its source, rebuild `helper/main.swift` with `bash helper/build.sh --release` in a
clone of the repository at the release tag, with the Swift toolchain the lock names, and compare the sha256.
`helper/history.json` lists every helper version published.

## Behaviour

- The step (`/fetch-voice-memos`, `dt run @dreamteamer/connectors-macos voice-memos-step [--dry-run] [--since
  YYYY-MM-DD]`, or `npx dt-voice-memos [copy]` with the same flags) copies the folder's settled memos it has not
  copied yet, then files this workspace's spool into the inbox.
- A memo still being recorded, or not yet synced from iCloud, is left and copied whole by a later run. A copy whose
  length disagrees with the store's is not counted as copied.
- A memo whose title starts with the personal marker (`Personal` unless `VOICE_MEMOS_PERSONAL_MARKER` sets
  another; any letter case, after leading spaces) is never copied; it is counted. The marker is read as
  `VOICE_MEMOS_FOLDER` is, the process's variable first, then the workspace's `.env`, then the user file; an empty
  export counts as unset, and a line that sets it empty is refused.
  `auto on` records it for the agent, and the step, `auto status` and `dt doctor` say when `.env` has changed
  since. Until then the step judges each spool item's title against its own marker before filing: one the agent
  copied under the older marker is removed from the spool, never filed, and counted.
- A file is named `YYYY-MM-DD HHMM <title>.m4a`; a `.qta` memo becomes an `.m4a` holding its stereo track (ffmpeg
  stream copy, no re-encode, at filing).
- Every output, note, log and state file holds counts, never a memo's title. The one exception is a spool item's
  sidecar, until it is filed.
- The package keeps its files under `~/Library/Application Support/dreamteamer-connectors-macos/`; it writes
  nothing into the workspace but the inbox's files and `voice-memos-intake.json`.

Exit codes of the step: 0 done (or skipped: not a Mac, or no helper placed), 2 usage, 3 the helper's read was
refused or the run failed, 4 the placed helper is not the package's, 5 no such folder or a name the helper does
not take, 6 the folder is held by another workspace on this Mac, 7 the intake file cannot be read. No exit of the
step stops `/process-new-meetings`.

`npx dt-voice-memos` verbs: `setup [--retire-now]`, `auto on [--take-over] [--name <text>]`, `auto off`,
`auto status`, `harden`, `recopy` (held copies are copied again), `spool discard`, `folder release` (this
workspace's folder claim on this Mac), `uninstall [--discard-spool] [--this-mac]`. Settings: `VOICE_MEMOS_FOLDER`,
`VOICE_MEMOS_PERSONAL_MARKER`, `VOICE_MEMOS_INBOX`, `DT_WORKSPACE`. Each is read as the engine reads every key: the
process first, then the workspace's `.env`, then the user file `~/.config/dreamteamer/env`; an empty export counts as
unset. `dt list env` lists them, with `launchctl`, the helper and its grant, as `env` records.

## Not in 0.4.0

- Transcribing in the background: the agent copies; filing, importing and transcribing happen in
  `/process-new-meetings`.
- A lock across Macs: the intake file is a convention that holds once the other Mac has pulled it.
- A verb that replaces a placed helper: there is one helper version.
