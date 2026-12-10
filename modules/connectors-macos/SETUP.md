# Setting up the macOS connector

Copying Apple Voice Memos needs one thing prepared on each Mac: the package's helper, placed under your
Application Support and granted Full Disk Access by a person. Automatic intake is a second, optional thing, on one
Mac per workspace. The module declares both as its **setup unit**, `macos-voice-memos`: `dt doctor` prints the
unit's rows and `dt status` its one line.

**The unit only reads.** It reads the files the package keeps under
`~/Library/Application Support/dreamteamer-connectors-macos/`, the helper's signature with `codesign` (display
only), whether System Integrity Protection is on with `csrutil status`, `launchctl print` for this workspace's
agent and `launchctl print-disabled` for Login Items, the Mac's hardware id with `ioreg`, the workspace's
`VOICE_MEMOS_FOLDER` and `voice-memos-intake.json`, and `git status` of that file. It starts no helper, opens no
file of the Voice Memos store, makes no network call, asks nothing, and has no action: `dt setup
macos-voice-memos` shows the same rows and changes nothing. **Every fix is a command a person runs**, printed whole
on its row.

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

## The rows

| row | what each state means |
|---|---|
| `platform` | `ready` on macOS. Off a Mac it is `configured` ("not a Mac, nothing to set up here; /fetch-voice-memos is skipped") and it is the only row: nothing is missing and nothing blocks. |
| `tools` | `configured` when `launchctl` and `afinfo` are there (both ship with macOS). `blocked` names what is missing. A missing `ffmpeg` or `ffprobe` is said and does not block: only a `.qta` memo needs them, at filing. |
| `helper` | `missing`: no helper is placed on this Mac; the fix is `npx dt-voice-memos setup` in a terminal of your own, then the grant. `configured`: helper 1, its full sha256, equal to the package's, with its path. `blocked`: the file at the helper's path differs from the package's helper, so every run refuses it; a person removes that file and its Full Disk Access entry, then runs `setup`. |
| `earlier helper` | `ready`: none on this Mac. `blocked`: a helper built by 0.1.x or 0.2.0 is still on disk, named with the setting that pointed there; the fix is the order of "From 0.2.0": the new helper's first read, the old entry removed, every workspace on 0.4.0, then `setup` and `RETIRE`. `configured`: only 0.2.0's list or note remains (they hold file names, which hold titles); `setup` and `FORGET` remove them. |
| `system protection` | What `csrutil status` reports, read only. `configured`: System Integrity Protection is on, so macOS enforces the helper's hardened runtime. `blocked`: it is off, so macOS does not enforce the hardened runtime and a program of this user can run its own code inside the helper; nothing in this package changes it, and the copy still runs. `unverified`: macOS gave no plain answer. |
| `Voice Memos folder` | `configured`: the folder this workspace reads (`Meetings (default)`, a name, or `every folder`) with the live-memo count of its last read, or `(not read yet)`, and the line "a folder named * exists; * means every folder" when one does. It names no other folder. `blocked`: the last run found no folder of that name; a name the helper does not take; or another workspace on this Mac reads an overlapping folder (`npx dt-voice-memos folder release` in that workspace). |
| `Voice Memos access` | What the last run proved about the helper placed now. `ready`: this helper, by its sha256, read the store at the time shown, with the counts. `unverified`: no run is recorded, or the last run was not by the helper placed now. `missing`: the helper's read was refused; add its file under Full Disk Access and switch it on, or, when its entry is already listed and on, switch it off and on. `blocked`: the last run failed. Each fix ends with the first read: `dt run @dreamteamer/connectors-macos voice-memos-step --dry-run`. |
| `automatic intake` | `configured`: off on this Mac. `ready`: on here, loaded, with the last tick. `missing`: on here but not loaded (fix: `auto on`). `blocked`: switched off in System Settings → General → Login Items (switch it on there); on here, but intake is held by another Mac (fix: `auto off`); this Mac's state came from another Mac, a migration or a restore (fix: `auto on --take-over` here, or `auto off` on the other Mac); the agent's `node` is missing (fix: `auto on`); the agent reads another folder than `.env` says, or leaves out another personal marker than `.env` says (fix: `auto on` again). |
| `intake Mac` | `configured`: no Mac is named (two Macs copying by hand can import one memo twice; `auto on` on one Mac names it), or another Mac holds intake since the time shown. `ready`: this Mac holds it. `unverified`: written here, not committed (commit and push `voice-memos-intake.json`). `blocked`: the intake file cannot be read (a conflict in it?). |
| `spool` | `ready`: empty. `configured`: copies to file, with the oldest's age. `unverified`: the oldest copy is older than 3 days (fix: `/process-new-meetings` on this Mac), or copies are held (fix: `npx dt-voice-memos recopy`). `blocked`: copies made while this Mac held intake, held elsewhere now (fix: `auto on --take-over` here, or `npx dt-voice-memos spool discard`). |

No row reads the system's privacy database, so no row can say that an entry exists or is switched on. `ready` on
the access row means one thing: this helper, by its sha256, read the store at the time shown. No row prints a
memo's title or a path inside the Voice Memos store.

## Reading `dt status`

- `ready · verified <time>`: every row is fine, and the helper last read the store then.
- `configured`, naming a row as `missing` or `unverified`: the next command is on the line.
- `blocked`, naming the row: the copy will not run until that row's fix is done.
