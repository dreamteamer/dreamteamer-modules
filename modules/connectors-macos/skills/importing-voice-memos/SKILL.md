---
name: importing-voice-memos
description: Copy new Apple Voice Memos into the recordings inbox with the voice-memos-step script. Use on a Mac before /process-new-meetings, for /fetch-voice-memos, "get my voice memos", or setting up or switching Voice Memos intake.
---

# importing voice memos

## What you are doing

You copy the new memos of one Apple Voice Memos folder into the recordings inbox, and file what the automatic
agent copied. The pipeline then treats them like any file dropped there: `/fetch-new-recordings` imports, matches
and `/transcribe-recording` transcribes. You never read the Voice Memos store yourself. One helper, shipped built
inside the package and granted Full Disk Access by the person, does; this session never needs a grant.

Placing the helper, granting it, switching automatic intake on or off, retiring 0.2.0's helper and uninstalling
are the person's, in a terminal of their own. You run the step, read what it prints, and tell them.

## Do this

1. From the workspace root, `/fetch-voice-memos`, which is:
   `dt run @dreamteamer/connectors-macos voice-memos-step [--dry-run] [--since YYYY-MM-DD]`.
   With `--dry-run` it reads the store through the helper and copies nothing.
2. Read its lines and its exit code (the table below), and say them in your report: counts, the folder, whether
   automatic intake is on here. Never a memo's title.
3. Each memo lands in `<first INBOX_FOLDERS root>/meeting-recordings/` as `YYYY-MM-DD HHMM <title>.m4a`; a `.qta`
   memo is stream-copied to `.m4a` at filing.
4. Continue with `/process-new-meetings` (or `/fetch-new-recordings`). Whatever the step printed, the pipeline
   goes on with the inbox as it is: no line and no exit of this step stops it.

## What it prints, and what to do

| it printed | it means | you |
|---|---|---|
| `voice memos: <n> filed into the inbox, … · folder: … · automatic intake: …`, **exit 0** | the helper read the store; copies were made and the spool was filed (none on a dry run) | go on |
| `voice memos: <n> in <folder> from before intake started here: …` | the first run noted the memos already in the folder and left them | say it; `npx dt-voice-memos --since <YYYY-MM-DD>` copies them, and reaching back past memos already imported through the inbox is the person's call |
| `voice memos: <n> in <folder> from before intake moved here … left to the previous intake Mac <name> …` | intake moved here; memos started before it moved were the other Mac's, which may have filed them, and none of them is copied here | say it; give the person the two fixes it printed: `/fetch-voice-memos` on that Mac, or, if it is gone, `npx dt-voice-memos --since <YYYY-MM-DD>` here |
| `voice memos: folder changed: <n> earlier memos left for --since` | `VOICE_MEMOS_FOLDER` widened; memos older than the change are left | say it, as above |
| `voice memos: automatic intake reads <folder>; .env says <folder>: …` | the agent was switched on with another folder | give the person the line: `npx dt-voice-memos auto on` again, theirs |
| `voice memos: intake is held by <name>; this Mac copies nothing` | another Mac holds intake for this workspace | say it; if copies wait here, give the person the two fixes it printed |
| `voice memos: blocked: this Mac's state came from another Mac …` | this Mac was migrated or restored from another | give the person the two fixes it printed |
| `voice memos: skipped — not a Mac` | nothing to do here | say it, go on |
| `voice memos: skipped — … not placed on this Mac …` | the person never set this up | say it; "From install to the first copy" below is theirs |
| `voice memos: refused — … not the one this package pins …`, **exit 4** | the file at the helper's path is not the package's helper; nothing was started | give the person the line; the fix is theirs |
| `the helper did not read the store …`, **exit 3** | the helper's Full Disk Access grant is missing or no longer covers it, or the run failed | give the person the path it printed and the grant step |
| `no Voice Memos folder has the name …` or `… not a folder name the helper takes`, **exit 5** | `VOICE_MEMOS_FOLDER` names no folder of the store, or a name the helper refuses | say it; the person sets the folder (see "The folder") |
| `… overlaps one held by the workspace …`, **exit 6** | another workspace on this Mac reads that folder | say it; the person frees it there: `npx dt-voice-memos folder release` |
| `voice-memos-intake.json cannot be read …`, **exit 7** | the intake file is broken (a git conflict?) | say it; the person repairs and commits it |
| `another copy holds this Mac's lock …`, **exit 0** | a copy was running (the agent, or another workspace) | go on; the next run copies |
| a usage line, **exit 2** | a flag the step does not take (`--folder` is gone: the folder is `VOICE_MEMOS_FOLDER`) | run it again without it |

`dt doctor` shows the same picture under `macos-voice-memos`: the helper, the earlier helper, the folder, the
access, automatic intake, the intake Mac and the spool. `npx dt-voice-memos auto status` reads only; you may run
it.

## The person's steps

These are the person's, in a terminal of their own: a session runs none of `setup`, `auto on`, `auto off`,
`uninstall`, `spool discard` or `folder release`, and types none of their words. Give the person the list that
fits, whole.

### What the grant exposes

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

### The folder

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

### From install to the first copy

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

### Switching automatic intake on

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

### Switching it off

1. On the Mac that holds intake, in a terminal of your own: `npx dt-voice-memos auto off`. No word is asked: it
   only takes away.
2. Commit and push the intake file, as `auto off` prints it: `git add voice-memos-intake.json && git commit -m
   "Voice Memos intake switched off" && git push`.
3. Run `/process-new-meetings` (or `/fetch-voice-memos`) on this Mac: what the agent copied before it was switched
   off waits in this Mac's spool, and the step files it.

### Moving intake to another Mac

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

### From 0.2.0 (or 0.1.x)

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

### Uninstall, and taking the grant back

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

## Don't

- Never run `npx dt-voice-memos setup`, `npx dt-voice-memos auto on`, `npx dt-voice-memos auto off`,
  `npx dt-voice-memos uninstall`, `npx dt-voice-memos spool discard` or `npx dt-voice-memos folder release`, and
  never type their words (`ON`, `TAKE OVER`, `RETIRE`, `FORGET`, `UNINSTALL`, `DISCARD`) through a terminal,
  `script`, a pseudo-terminal or anything else. The typed word stops a slip; it is the person's act either way.
- Never place, move, replace, sign, `chmod` or delete the helper, and never build one.
- Don't grant, or ask for, Full Disk Access to anything but the helper path `setup` prints.
- Don't read the Voice Memos store, the privacy database or the package's folder under Application Support to
  find out more: the step's lines, `auto status` and `dt doctor` are what there is.
- Don't edit `.env` or `voice-memos-intake.json` for the person, and don't commit or push the intake file.
- Don't put a memo's title in a record, a commit message or a report beyond the file it became.
