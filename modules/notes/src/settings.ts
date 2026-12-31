// The keys this module reads, each a non-empty process value first, then the engine's layers: the workspace's .env, then
// the user file. Never by opening .env here.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { dt } from "./engine.ts"

const KEYS = [
  "INBOX_FOLDERS",
  "FILES_FOLDER",
  "NOTES_INBOX_SUBFOLDERS",
  "NOTES_PERSONAL_MARKER",
  "NOTES_MIN_SECONDS",
  "TRANSCRIPTION_HOME",
  "TRANSCRIPTION_LANGUAGE",
] as const

export interface Settings {
  /** inbox root → the folders under it this workspace reads */
  inboxes: { root: string; folders: string[] }[]
  /** how many named roots are not on this machine */
  missingRoots: number
  filesFolder: string | null
  marker: string
  minSeconds: number
  transcriptionHome: string
  language: string | undefined
}

const expand = (p: string) => path.resolve(p.trim().replace(/^~(?=$|\/)/, os.homedir()))

/** INBOX_FOLDERS as its roots: one a line, or several on a line separated by commas; a folder whose own name holds a
 *  comma is taken whole when it exists. */
function roots(raw: string): string[] {
  return raw
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean)
    .flatMap(l => (l.includes(",") && !fs.existsSync(expand(l)) ? l.split(",").filter(p => p.trim()) : [l]))
    .map(expand)
}

export function settings(root: string): Settings {
  const layered = dt.layeredEnv({ root } as Parameters<typeof dt.layeredEnv>[0], process.env)
  const get = (key: (typeof KEYS)[number]) => {
    const own = process.env[key]
    const value = own?.trim() ? own : layered.get(key)?.value
    return value?.trim() ? value.trim() : undefined
  }
  const all = [...new Set(roots(get("INBOX_FOLDERS") ?? ""))]
  const here = all.filter(r => fs.existsSync(r))
  const subs = (get("NOTES_INBOX_SUBFOLDERS") ?? "notes")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean)
  for (const s of subs)
    if (path.isAbsolute(s) || s.split(/[\\/]/).includes(".."))
      throw new Error("NOTES_INBOX_SUBFOLDERS names folders inside an inbox root, not paths")
  const min = Number(get("NOTES_MIN_SECONDS") ?? 0)
  if (!Number.isFinite(min) || min < 0) throw new Error("NOTES_MIN_SECONDS is not a number of seconds")
  const files = get("FILES_FOLDER")
  return {
    inboxes: here.map(r => ({ root: r, folders: subs.map(s => path.join(r, s)) })),
    missingRoots: all.length - here.length,
    filesFolder: files && fs.existsSync(expand(files)) ? expand(files) : null,
    marker: get("NOTES_PERSONAL_MARKER") ?? "Personal",
    minSeconds: min,
    transcriptionHome: expand(get("TRANSCRIPTION_HOME") ?? "~/.cache/dreamteamer/transcription"),
    language: get("TRANSCRIPTION_LANGUAGE"),
  }
}

/** A Note's `audio` as a file on this machine, or null. */
export const audioFile = (audio: unknown, s: Settings): string | null => {
  const m = /^\$\{env:FILES_FOLDER\}\/(.+)$/.exec(String(audio ?? ""))
  const file = m ? s.filesFolder && path.join(s.filesFolder, m[1]) : String(audio ?? "")
  return file && path.isAbsolute(file) && fs.existsSync(file) ? file : null
}
