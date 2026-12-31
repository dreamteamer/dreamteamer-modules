---
name: notes-sync
description: file new recordings as Notes, link each to its call, transcribe it on this machine and tag it
argument-hint: "[--dry-run]"
---
load the `working-with-notes` skill, then run `dt notes sync $ARGUMENTS` from the workspace root; in the background when
several recordings wait, since each is transcribed here. report its counts and what it left for the person and why, never a
title or a file name. then commit the Notes it wrote by id, or say they are not committed. never push.
