// The doctor's rows: whether anything a sync would file or transcribe has waited more than a day. A schedule that
// stopped says nothing by itself, and this is where it shows. Counts only, and no write.
import fs from "node:fs"
import type { DoctorRow, Workspace } from "dreamteamer"
import { dt } from "./engine.ts"
import { settings } from "./settings.ts"
import { onPath } from "./files.ts"
import { notReady } from "./transcriber.ts"
import { inboxPlan, notesOf, STOPS, type Run } from "./steps.ts"

const DAY = 24 * 3_600_000

export function doctorNotes(ws: Workspace, now = Date.now()): DoctorRow[] {
  const rows: DoctorRow[] = []
  let run: Run
  try {
    run = {
      ws,
      store: new dt.Store(ws),
      settings: settings(ws.root),
      dryRun: true,
      wrote: new Set(),
      say: () => {},
      failed: 0,
    }
  } catch (e) {
    return [{ label: "settings", state: "bad", detail: (e as Error).message, fix: "correct it in .env" }]
  }
  const s = run.settings
  if (!s.inboxes.length && !s.missingRoots)
    rows.push({ label: "inbox", state: "ok", detail: "INBOX_FOLDERS is not set: nothing is filed on this machine" })
  else if (!s.inboxes.length)
    rows.push({
      label: "inbox",
      state: "warn",
      detail: "no INBOX_FOLDERS folder is on this machine, so nothing is filed",
      fix: "correct INBOX_FOLDERS in .env, or start whatever brings the folder here",
    })
  else {
    const { plans, unread, shut, stop } = inboxPlan(run)
    const waiting = plans.filter(p => p.action === "import")
    // when it arrived, not when it was recorded: a move into the inbox sets the change time
    const late = waiting.filter(p => now - fs.statSync(p.file.path).ctimeMs > DAY).length
    const held = plans.filter(p => p.action === "held").length
    const detail =
      `${waiting.length} to file${late ? `, ${late} of them for more than a day` : ""}` +
      `${held ? ` · ${held} left for you (dt notes status --held)` : ""}${unread.length ? ` · ${unread.length} could not be read` : ""}` +
      `${shut.length ? ` · ${shut.length} folders could not be opened` : ""}` +
      `${s.missingRoots ? ` · ${s.missingRoots} of the folders not on this machine` : ""}`
    const fix = shut.length
      ? "let whatever runs the sync open that folder (dt notes status --held names it)"
      : (stop ?? "dt notes sync, and see that whatever runs it still does")
    rows.push(
      late || shut.length ? { label: "inbox", state: "warn", detail, fix } : { label: "inbox", state: "ok", detail }
    )
    if (!s.filesFolder)
      rows.push({
        label: "archive",
        state: "bad",
        detail: "FILES_FOLDER is not a folder on this machine, so nothing can be filed",
        fix: "set FILES_FOLDER in .env",
      })
    if (!onPath("ffprobe"))
      rows.push({
        label: "ffprobe",
        state: "bad",
        detail: "not on PATH, so no recording's length can be read and nothing is filed",
        fix: "install ffmpeg, which brings it",
      })
  }
  const stops = (n: { fields: Record<string, any> }) => Number(n.fields.sync?.stops ?? 0) >= STOPS
  const pending = notesOf(run).filter(n => n.fields.transcription === "pending")
  const old = pending.filter(n => now - Date.parse(String(n.fields.created)) > DAY).length
  const stop = notReady(ws.root, s)
  if (pending.length || !stop)
    rows.push({
      label: "transcripts",
      state: old ? "warn" : "ok",
      detail: `${pending.length} waiting${old ? `, ${old} of them for more than a day` : ""}${stop ? ` · ${stop}` : ""}`,
      ...(old
        ? {
            fix:
              stop ??
              (pending.some(stops)
                ? "dt notes transcribe <note>, for the ones the transcriber stopped on"
                : "dt notes sync"),
          }
        : {}),
    })
  return rows
}
