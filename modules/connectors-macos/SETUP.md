# Setting up the macOS connector

Copying Apple Voice Memos needs one thing prepared on each Mac: a small helper that a person grants Full
Disk Access. The module declares each requirement as an **env item** (`dt list env`, one record per id, as `env/<id>`: the
four tools, the helper, its Full Disk Access, and the six `VOICE_MEMOS_*` settings, all macOS only) and its
**setup unit**, `macos-voice-memos`. `dt doctor` prints the unit's rows and `dt status` its one line.

**The unit reads, and builds the helper once.** It looks at the helper's file, shows its signature with
`codesign`, reads whether System Integrity Protection is on with `csrutil status`, looks for each tool on
`PATH`, reads `VOICE_MEMOS_FOLDER`, and reads the note the step left after its last run. It starts no
helper, opens no file of the Voice Memos store and asks nothing. Its one action, `build-helper`
(`dt setup macos-voice-memos --item voice-memos-helper --allow machine`), builds the helper with `swiftc` and signs
it with the hardened runtime. It is planned only while nothing is at the helper's path and refuses when
anything is: a helper that is there is never rebuilt, because a new build voids its grant. **The grant is
the owner's act**: `dt setup macos-voice-memos --item voice-memos-helper-disk-access` prints the step and performs
nothing. **Every other fix is a command a person runs**, printed whole on its row. The README has the
numbered steps, from install to a first copy.

## The rows

| row | what each state means |
|---|---|
| `platform` | `ready` on macOS. Off a Mac it is `configured` ("not a Mac, nothing to set up here; `/fetch-voice-memos` is skipped") and it is the only row: nothing is missing and nothing blocks. |
| `sqlite3`, `launchctl`, `codesign`, `swiftc` | One row each. `ready` when the tool is on `PATH`, as the engine's own tool probe reads one; `blocked` when it is not, on its own row. `swiftc` counts only while no helper is built (with a helper it reads `configured`, "not needed"); it comes with Xcode's command-line tools (`xcode-select --install`), the other three ship with macOS. `ffmpeg` is the recordings module's requirement and has no row here. |
| `helper` | `missing`: not built on this Mac. `dt setup macos-voice-memos --item voice-memos-helper --allow machine` builds it once, signed with the hardened runtime; then the grant, to that one file. `blocked`: the file is there and not executable; `chmod u+x` on its path, never a rebuild, because a new build voids its grant. `configured`: the file and the day it was built. The row never prints VOICE_MEMOS_HELPER_DIR's value: set, it names the file by that key, and `npx dt-voice-memos harden`, run with that key, prints the full path the grant needs; unset, it names the default, `~/Library/Application Support/dreamteamer/voice-memos-helper/voice-memos-helper`. |
| `helper hardening` | No row while there is no helper. `configured`: signed with the hardened runtime and no entitlements, with its flags. `blocked`: signed without it (a helper built by 0.1.x), or with entitlements; a program of the same user could run its own code inside such a helper, so the copy refuses to start it. The fix is a person's, in a terminal of their own: `npx dt-voice-memos harden --resign`, then the helper's Full Disk Access entry off and on. |
| `system protection` | What `csrutil status` reports, read only. `configured`: System Integrity Protection is on, so macOS enforces the helper's hardened runtime. `blocked`: it is off, so macOS does not enforce the hardened runtime and a program of this user can run its own code inside the helper; nothing in this package changes it, and the copy still runs. It is a setting of the Mac that its owner turns back on from macOS Recovery. `unverified`: macOS gave no plain answer (a custom configuration, or none). |
| `Voice Memos folder` | `configured`: "only the folder VOICE_MEMOS_FOLDER names" when it is set (its value is never printed) (read as the tool reads it: the environment, then the workspace's `.env`), or every folder, naming the setting that narrows it. `blocked`: the last run, with the helper on disk now, found no folder of the set name and copied nothing; set it to a folder's name as the Voice Memos app shows it, or remove it, then the step's dry run. |
| `Voice Memos inbox`, `Voice Memos copy record` | Where a copy writes: `VOICE_MEMOS_INBOX` (a folder) and `VOICE_MEMOS_STATE` (the file listing the memos already copied). `ready` unset, falling back to the first `INBOX_FOLDERS` root and to `~/.local/state/dreamteamer/voice-memos-copied.tsv`; `ready` set to an existing folder, or to a file whose folder exists (the record is written on the first copy). `missing`: set but empty, which the copy would silently treat as unset, or a path that is not there (a copy record that is a folder, or whose folder does not exist, would otherwise start a fresh record, so memos already copied could be copied again). Each detail names its key and never its value; the fix is `dt setup macos-voice-memos --item <KEY> --input <KEY>=…` (a key's item is named its key). |
| `Voice Memos access` | What the last run proved about the helper that is on disk now. `unverified`: no run is recorded, or the helper was built or signed since the last run, which is the state right after `harden --resign`. `ready`: this helper read the store at the time shown, as a dry run or a copy, with the counts. `missing`: the helper did not read the store; add its file under Full Disk Access and switch it on, or, when its entry is already listed and on, switch it off and on. `blocked`: the last run failed, with its exit code, or was refused. The fix of each open state ends with the step's dry run, which reads the store through the helper, copies nothing, and records the result: `dt run @dreamteamer/connectors-macos voice-memos-step --dry-run`. |

No row reads the system's privacy database, so no row can say that an entry exists or is switched on.
`ready` means one thing: this helper, by its checksum, read the store at the time shown. No row prints a
memo's title or a path inside the Voice Memos store.

## Reading `dt status`

- `ready · verified <time>`: every row is fine, and the helper last read the store then.
- `configured`, naming a row as `missing` or `unverified`: the next command is on the line.
- `blocked`, naming the row: the copy will not run until that row's fix is done.

## What the grant exposes

Full Disk Access is granted to one file, the helper, and to nothing else: not a terminal, not an editor,
not `node`, not an agent session. What that grant still allows is worth knowing before giving it.

- **Any program running as you can start the helper.** It then gets, in a folder it names, a copy of the
  Voice Memos database and of the audio changed since a moment it names, from every folder, and of files
  named `CloudRecordings.db*`, `*.m4a` and `*.qta` at the top of any folder it names as the store. The
  helper takes its source and its destination as arguments; `VOICE_MEMOS_FOLDER` and `--folder` are
  applied after it, by the tool. A link or a folder named like a memo is copied as it is.
- **What the hardened runtime closes** is the wider thing: another program's code running inside the
  helper, where it could read any file on the disk.
- **The grant is tied to the exact program.** A different program at the helper's path is not granted,
  and a helper that was built or signed again is a different program until its entry is switched off and
  on. The grant lasts until you remove the entry.
- **Switching the entry off and on grants whatever file is at the helper's path at that moment.**
  "Hardened" is a flag any program can carry, so no check here tells this package's helper from another
  program put in its place. Switch the entry only right after a command of your own built or re-signed
  the helper; `npx dt-voice-memos harden` prints its checksum and whether it is byte for byte what this
  package's source builds, so you have something to compare.
