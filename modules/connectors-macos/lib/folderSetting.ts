// VOICE_MEMOS_FOLDER: the one Voice Memos folder a copy takes. ONE reader for the whole package: the step, the
// engine, `auto on`, setup and the setup unit `dt doctor` reads all decide the folder in lib/voiceMemos/folder.ts,
// which this file re-exports, so they cannot disagree about where the key is set.
//
// The process's own variable first (a value of spaces only counts as unset), then the engine's layered value:
// this workspace's .env, then the user file (cr-dt-012), read by the engine and never by opening .env here. An
// empty value, or no layer holding one, is null (the copy then takes Meetings).
//
//   node folderSetting.js <workspace root>    prints the folder and a newline, or nothing; exits 0
//                                             with no engine reachable: one line saying how to install it; exits 4
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { NoEngine } from "./engine.ts"
import { folderSetting } from "./voiceMemos/folder.ts"

export { FOLDER_SETTING, folderLine, folderSetting } from "./voiceMemos/folder.ts"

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
