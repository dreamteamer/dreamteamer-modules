// VOICE_MEMOS_FOLDER: the one Voice Memos folder a copy takes. ONE reader for the whole package: the tool
// (`dt-voice-memos`, which runs this file with node), the step that runs the tool, and the setup unit `dt doctor`
// reads all decide the folder here, so they cannot disagree about a line of the workspace's .env.
//
// The process's own variable first (a value of spaces only counts as unset), then the workspace's .env: the
// last `VOICE_MEMOS_FOLDER=` line, `export ` allowed in front, spaces allowed around the `=`, one pair of matching
// quotes taken off, a quote inside a name kept. An empty value, or no line, is null (the engine then takes Meetings).
//
//   node folderSetting.js <workspace root>    prints the folder and a newline, or nothing; exits 0
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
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
  const folder = folderSetting({ env: process.env, root: process.argv[2] || process.cwd() })
  if (folder !== null) process.stdout.write(`${folder}\n`)
}
