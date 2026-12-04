---
name: fetch-voice-memos
description: copy the Apple Voice Memos recorded since the last run into the recordings inbox, through the one helper that holds the grant
argument-hint: "[--dry-run] [--since YYYY-MM-DD] [--folder <name>]"
---
**`npx dt-voice-memos harden --resign` is a person's act: never run it, never type its word, and never
rebuild, move or sign the helper.** If the copy is refused, give the person the line it printed: the fix
is theirs.

Load the `importing-voice-memos` skill, then run the step from the workspace root, once:

```
dt run @dreamteamer/connectors-macos voice-memos-step $ARGUMENTS
```

Say what it printed and its exit code. A `voice memos: skipped` or `voice memos: refused` line, and any
exit that is not 0, goes in the report and is never a reason to stop what called this: the skill says
what each line and each exit means, and what to tell the person.
