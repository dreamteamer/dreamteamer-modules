# @dreamteamer/notes

A **Note** is what one person captures: a voice memo, a recording, a pasted transcript, a typed thought. A
**Conversation** ([`@dreamteamer/conversations`](../conversations)) is what happens between people: a call, a chat, a
mail thread. A Note names the conversations it belongs to. That is the whole model.

Drop audio in a folder, run one command, and each recording is a Note: archived, linked to the call it is of,
transcribed on your own machine with the voices told apart, and tagged. The command is safe to put on a schedule.

## Install

**First, if the workspace already keeps a `notes` collection of its own.** Most releases of `dreamteamer init` made one as
a starter: look for `modules/default/collections/notes.collection.yaml`. Two collections cannot have one name, so with
it there this package is refused (`name collision on collection "notes"`), and nothing removes it for you. Do this
before installing: afterwards the workspace no longer compiles, and a rename needs it to. If you kept notes in it, make
their `title` a `name` and they carry over as they are; then remove the definition, never the records:

```bash
npx dreamteamer rename-field notes --name title --to name      # only if it holds notes
git rm modules/default/collections/notes.collection.yaml
git commit -m "notes come from @dreamteamer/notes"
```

Then:

```bash
npm install @dreamteamer/notes
npm install @dreamteamer/conversations @dreamteamer/recordings     # calls to link to, and the transcriber
```

`@dreamteamer/recordings` brings the offline transcriber. Its own collections, and the `meetings` they hang off, are an
older model of the same thing: switch the module off and only its transcriber is used. In `package.json`, beside the two
variables the Notes' paths are written with:

```json
{
  "dreamteamer": {
    "disable": ["modules/recordings"],
    "vars": ["FILES_FOLDER", "INBOX_FOLDERS"]
  }
}
```

Then:

```bash
npx dreamteamer compile
npx dreamteamer notes transcriber setup          # prints the size of the models; add --yes to download them
```

`ffmpeg` (with its `ffprobe`) and `uv` have to be on PATH, for a schedule as well: `cron` and launch agents start with a
very short one. `conversations` and `recordings` are both optional: without the first a Note is linked
to nothing, without the second it stays `pending`.

| in `.env` | for |
|---|---|
| `INBOX_FOLDERS` | one or more folders, separated by commas; new audio is read from the `notes/` subfolder of each |
| `FILES_FOLDER` | where recordings are archived, under `notes/<year>/<month>/` |
| `NOTES_INBOX_SUBFOLDERS`, default `notes` | the subfolders to read; add `meeting-recordings` for the Voice Memos connector |
| `NOTES_PERSONAL_MARKER`, default `Personal` | a recording whose title has this word anywhere in it is left for you |
| `NOTES_MIN_SECONDS`, default `0` | a recording shorter than this is left for you |
| `TRANSCRIPTION_LANGUAGE`, default `auto` | `en` or `he`. The recognizer is tuned for Hebrew, and with `auto` it can hear English as Hebrew: set `en` when that is what you speak |
| `TRANSCRIPTION_HOME` | where the models live, by default `~/.cache/dreamteamer/transcription` |

## The one command

```bash
npx dreamteamer notes sync            # --dry-run says what it would do; --commit commits what it wrote
```

1. **File.** Each new file is copied to the archive, the copy is proved by its hash, a Note is written, and the original
   moves to the inbox's `trash/`. Nothing is deleted. The same bytes are never filed twice, whatever the name.
2. **Match.** A recording is linked to the call it covers, by time. Between two close calls it does not guess.
3. **Transcribe.** On this machine, told how many people the call has. It downloads nothing and sends nothing.
4. **Tag.** `voice-memo` or `recording`, `matched` or `solo`, `transcribed`, `speakers-named`, `summarized`. Your own tags are kept.

It prints counts, never a title. One run at a time; a run that died is finished by the next; nothing new writes nothing.

**Give the time in the filename** and a recording finds its call: `2031-03-05 0900 Northwind weekly.m4a`. The Voice Memos
connector does this by itself. A file's own date says when that copy was made, so a file with no time in its name is
filed under its day and matched to nothing until you set `recorded_at`.

### On a schedule

Run `dt notes sync` from whatever schedules jobs on your machine: `cron`, a launch agent, a recurring agent session. It has
to be able to read the workspace and the two folders. `dt doctor` warns when a file or a transcript has waited for more
than a day, which is how you notice that the schedule stopped.

Think before you add `--commit` there. A recorder hears everything, a doctor's appointment as well as a meeting, and git
keeps what it is given. Without it the Notes wait in your workspace until you have looked at them, and a later `--commit` does not take them along.
A Note that is committed brings the call it is on, with its invite's addresses, when git does not have that call yet.

## What it leaves alone

- A transcript you corrected is never replaced, and what you type above it stays.
- A call you take off a Note is not linked again; the tag `no-call` stops the matching for good.
- A recording left for you is listed by `dt notes status --held`; `dt notes import <file> --anyway` files it.
- A transcript is made again only once, when a Note filed with the default of two speakers turns out to be on a call of
  another size, and never after you named its voices, chose the number yourself or left a remark in
  `transcription_info.notes`. What you change while the audio is being transcribed is kept, and that transcript dropped.

## Naming voices and writing recaps

These take judgment, so a session does them and no script calls a model: `/notes-speakers` and `/notes-summarize`. By hand:

```bash
npx dreamteamer notes name notes/2031-03-05--northwind-weekly 0="Dana Oren" 1="Sam Diaz"
npx dreamteamer notes transcribe notes/2031-03-05--northwind-weekly --redo --speakers 3
```

A voice can also be a record, `0=contacts/dana-oren`, where `@dreamteamer/contacts` or `@dreamteamer/users` is installed.

## Voice Memos and Google Calendar

The connectors depend on `recordings` and `meetings`, so in a workspace that does without those they do not compile. Switch
them off the same way and run their programs directly:

```json
{
  "dreamteamer": {
    "disable": ["modules/recordings", "modules/connectors-macos", "modules/connectors-google-workspace"]
  }
}
```

```bash
npx dt-voice-memos                               # copies new memos into <inbox>/meeting-recordings/
npx dreamteamer notes sync                       # with NOTES_INBOX_SUBFOLDERS=notes,meeting-recordings
```

`@dreamteamer/conversations` says how a calendar becomes calls.

## Beside `@dreamteamer/recordings`

A workspace that uses `recordings` with its collections on is unchanged: this module reads its own `notes/` subfolder
and neither touches `meeting-recordings` records nor converts them.
