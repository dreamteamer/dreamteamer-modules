---
name: fetch-voice-memos
description: copy the new Apple Voice Memos of one folder into the recordings inbox, and file what the automatic agent copied, through the one helper that holds the grant
argument-hint: "[--dry-run] [--since YYYY-MM-DD]"
---
**`npx dt-voice-memos setup`, `auto on`, `auto off` and `uninstall`, and their typed words, are a person's acts:
never run them, and never place, move or sign the helper.** If the step is refused or blocked, give the person
the line it printed: the fix is theirs.

Load the `importing-voice-memos` skill, then run the step from the workspace root, once:

```
dt run @dreamteamer/connectors-macos voice-memos-step $ARGUMENTS
```

Say what it printed and its exit code. A `voice memos: skipped`, `refused` or `blocked` line, and any exit that is
not 0, goes in the report and is never a reason to stop what called this: the skill says what each line and each
exit means, and what to tell the person.
