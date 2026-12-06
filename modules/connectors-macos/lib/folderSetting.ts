// VOICE_MEMOS_FOLDER: the one Voice Memos folder a copy takes. ONE reader for the whole package: the tool
// (`dt-voice-memos`, which runs this file with node), the step that runs the tool, and the setup unit `dt doctor`
// reads all decide the folder here, so they cannot disagree about where the key is set.
//
// The process's own variable first (a value of spaces only counts as unset), then the engine's layered value:
// this workspace's .env, then the user file (cr-dt-012) — read by the engine, never by opening .env here. An
// empty value, or no layer holding one, is null: every folder is read.
//
//   node folderSetting.js <workspace root>    prints the folder and a newline, or nothing; exits 0
//                                             with no engine reachable: one line saying how to install it; exits 4
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { engineFor, NoEngine } from "./engine.ts"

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

/** VOICE_MEMOS_FOLDER: the process's own variable first, then the engine's layered value; null when none names a folder. */
export function folderSetting({ env, root }: { env: Env; root: string | null | undefined }): string | null {
  const own = env[FOLDER_SETTING]?.trim()
  if (own) return own
  if (!root) return null
  const held = engineFor(root)
    .layeredEnv({ root }, env as NodeJS.ProcessEnv)
    .get(FOLDER_SETTING)?.value
  if (held === undefined) return null
  const v = held.trim()
  return v === "" ? null : v
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    const folder = folderSetting({ env: process.env, root: process.argv[2] || process.cwd() })
    if (folder !== null) process.stdout.write(`${folder}\n`)
  } catch (e) {
    if (!(e instanceof NoEngine)) throw e
    process.stderr.write(`${e.message}\n`)
    process.exit(4)
  }
}
