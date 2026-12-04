// VOICE_MEMOS_FOLDER, read in ONE place for the whole package (cr-modules-025): the step, the engine, the agent's
// `auto on`, the doctor and Release 1's shell tool (through lib/folderSetting.ts, which re-exports this) all decide
// the folder here, so they cannot disagree about a line of the workspace's .env. It lives in lib/voiceMemos/ so the
// agent's installed copy (spec 12.1), which imports only node: builtins and this folder, carries it.
//
// The process's own variable first (a value of spaces only counts as unset), then the workspace's .env: the last
// `VOICE_MEMOS_FOLDER=` line, `export ` allowed in front, spaces allowed around the `=`, one pair of matching quotes
// taken off, a quote inside a name kept. An empty value, or no line, is null (the engine then takes Meetings).
import fs from "node:fs"
import path from "node:path"

export const FOLDER_SETTING = "VOICE_MEMOS_FOLDER"

type Env = Record<string, string | undefined>

/** The value of one .env line when it sets VOICE_MEMOS_FOLDER; undefined for any other line, null for an empty value. */
export function folderLine(line: string): string | null | undefined {
  const m = /^\s*(?:export\s+)?VOICE_MEMOS_FOLDER\s*=(.*)$/.exec(line)
  if (!m) return undefined
  let v = m[1].trim()
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) v = v.slice(1, -1)
  return v === "" ? null : v
}

/** VOICE_MEMOS_FOLDER: the process's own variable first, then the workspace's .env; null when neither names a folder. */
export function folderSetting({ env, root }: { env: Env; root: string | null | undefined }): string | null {
  const own = env[FOLDER_SETTING]?.trim()
  if (own) return own
  if (!root) return null
  let text: string
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8").replace(/^\uFEFF/, "")
  } catch {
    return null
  }
  let value: string | null = null
  for (const line of text.split(/\r?\n/)) {
    const v = folderLine(line)
    if (v !== undefined) value = v
  }
  return value
}
