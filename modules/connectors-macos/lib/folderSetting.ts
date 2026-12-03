// VOICE_MEMOS_FOLDER: the one Voice Memos folder a copy takes. ONE reader for the whole package: the tool
// (`dt-voice-memos`, which runs this file with node), the step that runs the tool, and the setup unit `dt doctor`
// reads all decide the folder here, so they cannot disagree about a line of the workspace's .env.
//
// The process's own variable first (a value of spaces only counts as unset), then the workspace's .env: the
// last `VOICE_MEMOS_FOLDER=` line, `export ` allowed in front, spaces allowed around the `=`, one pair of matching
// quotes taken off, a quote inside a name kept. An empty value, or no line, is null: every folder is read.
//
//   node folderSetting.js <workspace root>    prints the folder and a newline, or nothing; exits 0
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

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

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const folder = folderSetting({ env: process.env, root: process.argv[2] || process.cwd() })
  if (folder !== null) process.stdout.write(`${folder}\n`)
}
