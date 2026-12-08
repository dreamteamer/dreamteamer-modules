# @dreamteamer/recordings

Audio recordings of your meetings, each matched to its meeting and transcribed on your own machine:
Hebrew and English, speakers told apart.

```bash
npm install @dreamteamer/recordings @dreamteamer/meetings @dreamteamer/contacts @dreamteamer/companies @dreamteamer/users @dreamteamer/assets
npx dreamteamer compile
```

## the flow

1. Drop audio into `<an INBOX_FOLDERS root>/meeting-recordings/`, named `[date] [who]` where you can
   (`2026 08 30 1500 Northwind weekly.m4a`, `Dana Oren jul22.m4a`; a Hebrew month name works too).
2. `/fetch-new-recordings` — dedupes by content hash, archives each new file under
   `${env:FILES_FOLDER}/meeting-recordings/`, moves the original to the inbox root's `trash/`, and
   creates a `meeting-recordings` record.
3. `/match-recording-to-meeting` — links each recording to its meeting.
4. `/transcribe-recording` — writes the transcript into the recording record. On Apple Silicon with
   `whisper-cli`, recognition runs on the GPU (`--engine auto`, the default); elsewhere on the CPU.

A file handed straight to a session, or a pasted transcript, skips the inbox: the
`transcribing-recordings` skill covers both.

| alone | with others |
|---|---|
| recordings pulled from an inbox by content hash, matched to their meeting, transcribed; each meeting's `recordings` list generated from the recordings that point at it | **meeting-docs** reads the transcript: summarise, extract tasks, critique |

| needs | for |
|---|---|
| `@dreamteamer/meetings` (and what it needs) | the meeting a recording belongs to |
| `INBOX_FOLDERS` and `FILES_FOLDER`, declared by this module's env items (`reference: true` keeps them in `dreamteamer.vars`) | where recordings arrive (one root, or several separated by commas or newlines) and where they are archived (a local folder) |
| `ffmpeg`, `ffprobe`, `uv` and about 1.6 GB of models, downloaded once | transcribing audio; a pasted transcript needs only `uv` |
| optional: `TRANSCRIPTION_LANGUAGE` (`auto`, `he` or `en`), default `auto` | the language a run assumes when it names none; `auto` detects it, and a run's `--language` still wins |
| optional: `TRANSCRIPTION_HOME`, default `~/.cache/dreamteamer/transcription` | the one folder the transcriber keeps outside the package: `models/` (`diarization/`, `whisper-ct2/`, `whisper-ggml/`), `venv/` (reaching uv as `UV_PROJECT_ENVIRONMENT`, which the skill's preamble exports) and `asr/`, the raw recognizer output of each run. Copy `models/` to bring a machine up; delete the folder to uninstall |
| optional, on Apple Silicon: `whisper-cli` (`brew install whisper-cpp`) and 1.6 GB more of weights, which `download-gpu-weights` fetches once the binary is there | the GPU pass — recognition on Metal, four to five times faster than the CPU pass on an M4 Pro; without it the CPU pass runs as before, and `auto` says why in one line, the summary and the record |

## setup

Recording records, inbox ingestion and matching work with no setup. Transcribing audio needs this
machine prepared once. The module declares each requirement as an env item (`npx dreamteamer list env`, one
record per id), and its setup unit, `recordings`, provisions the files:

```bash
npx dreamteamer setup recordings --input FILES_FOLDER=<folder> --allow download --allow machine
npx dreamteamer setup recordings --verify --allow machine    # one CPU transcription of a shipped synthetic clip
npx dreamteamer status                                       # the unit's line: configured, blocked or ready
```

`ffmpeg` and `uv` have to be on PATH first; each reads `missing` on its own row until it is. The first command
writes `FILES_FOLDER` into `.env` (and `TRANSCRIPTION_HOME`, `INBOX_FOLDERS` or `TRANSCRIPTION_LANGUAGE`,
each given as `--input <KEY>=…`), provisions the Python environment and downloads each model, one action
per file; each download or machine change waits for its own `--allow`, and the consent prompt prints the
download's source, size, revision or checksum and licence. [SETUP.md](SETUP.md) lists the items, the
actions and what each status means, and the `ingesting-recordings` and `transcribing-recordings` skills carry the
procedures behind the three slash commands of the flow.

## 0.7.0 — the pipeline's requirements are env records; keys read through the engine's layers (cr-dt-011, cr-dt-012)

Needs engine 0.57.0. Every requirement of the pipeline is an `env` record (cr-dt-011): `FILES_FOLDER`, `INBOX_FOLDERS`, `TRANSCRIPTION_HOME`, the new `TRANSCRIPTION_LANGUAGE` setting, `ffmpeg`, `uv`, the Python environment and each model download, pinned and with its source, size and licence. `dt list env`, `dt doctor` and `dt get env/<id>` show each one's state on this machine, and every download or machine change waits for its own `--allow`. The transcriber and the inbox scan read their keys through the engine's layered reader (cr-dt-012), the shell, then the workspace's `.env`, then the user file `~/.config/dreamteamer/env`, and setup and doctor details name keys, never paths. Run `dt update @dreamteamer/recordings`, then `dt compile` and `dt doctor`.

## 0.6.4 — a Metal run survives a raw control character in whisper-cli's JSON (cr-modules-027)

Nothing to do but update. whisper.cpp (1.9.5 measured) can decode a token to a control character, a newline most
often, and write it into its `-oj` JSON unescaped; the Metal pass parsed that JSON strictly, so `Invalid control
character` threw away a run that had finished, however long, and only a CPU re-run (about 4-5x slower) got the
transcript. The JSON is now read leniently; in each word a tab or newline becomes a space and other control characters
are dropped. If whisper's JSON still cannot be read, the run stops
naming a copy of the raw output kept in the transcription cache (`$TRANSCRIPTION_HOME/asr/whisper-cli-unparsed-*.json`)
rather than losing it; nothing reads that copy back yet.

## 0.5.4 — a transcription run keeps what was written to the record while it ran

Nothing to do but update. `transcribe_meeting.py run` read the recording record before decoding and wrote that copy
back minutes later, so a field set on the record during the run — `meeting:` from `/match-recording-to-meeting`, the
pipeline's own next step, or a note added to the body — was silently dropped. The run now reads the record again just
before writing, and changes only `transcription` and the `## Transcript` section. A recording that lost its `meeting`
this way keeps it lost: set it again with `dt set meeting-recordings/<id> meeting=meetings/<id>`.

## 0.5.3 — matching a recording without the calendar sync (cr-modules-018)

Wording only; nothing to do. From core 0.13.0 the `fetching-meetings` skill ships with
`@dreamteamer/connectors-google-workspace`, not with core: `/match-recording-to-meeting` rung 2 now says that where it
is not installed, the ladder goes to rung 3 (a shim meeting) and says why, and the `ingesting-recordings` skill
describes the `<original> (English gloss)` name convention in place.

## 0.5.2 — INBOX_FOLDERS from the setup prompt is read as a list

Nothing to do. The setup asks for the inbox roots comma-separated, and 0.5.1 wrote that line into `.env` as it was,
so `/fetch-new-recordings` read it as one root that does not exist. A comma list given to `dt setup recordings` is
now stored one root per line, the documented format, and a comma list already in `.env` is read as its roots. A
folder whose name holds a comma stays one root. `/fetch-meeting-screenshots` (`@dreamteamer/meetings`) still reads
one root per line: if 0.5.1 stored yours with commas, put one root per line in `.env`.

## 0.5.1 — the nav is nav.yaml (cr-dt-008)

`display.nav.order` and `display.nav.section` removed from its descriptor — the nav is `nav.yaml` at the workspace root (engine 0.49), which you arrange; `display.nav.icon` stays. Nothing to do.

## 0.5.0 — on engine 0.48.0: the engine writes `.env` (CR-dt-007)

Nothing to do but `dt update @dreamteamer/recordings` on dreamteamer 0.48.0 or later, then `dt compile`; nothing a
workspace's records do changes. `set-home` is now an env action the engine writes into `.env` (a multi-line `INBOX_FOLDERS` is left as it is when nothing changed); `apply` runs the venv, the download and the CPU check only. Also in this release: hub-cache weights kept as a snapshot symlink read as on disk, and `set-home` no longer reports a write on every run when `INBOX_FOLDERS` is a multi-line quoted value.

## 0.4.0 — on engine 0.47.0 (CLI-first module lifecycle, CR-dt-006)

Nothing to do but `dt compile` after `dt update @dreamteamer/recordings` on dreamteamer 0.47.0 or later (the engine floor is `>=0.47.0`). New: the `recordings` setup unit: `dt install @dreamteamer/recordings --input files_folder=… --allow download --allow machine` provisions the venv and the models under TRANSCRIPTION_HOME (outside the workspace — a home inside it is refused); `dt setup recordings --verify --allow machine` transcribes a shipped synthetic clip on the CPU and writes the receipt.
