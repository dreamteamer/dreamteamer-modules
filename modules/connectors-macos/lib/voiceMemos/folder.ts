// VOICE_MEMOS_FOLDER, read in ONE place for the whole package (cr-modules-025; amendment A of cr-modules-020, spec
// 23.1): the step, the engine, `auto on`, `auto status`, `setup`, the doctor and Release 1's shell tool (through
// lib/folderSetting.ts, which re-exports this) all decide the folder here, so they cannot disagree about a line of
// the workspace's .env. It lives in lib/voiceMemos/ so the agent's installed copy (spec 12.1), which imports only
// node: builtins and this folder, carries it.
//
//   unset, empty, or spaces only   the folder named exactly `Meetings`
//   `*`                            every live memo: every folder, and memos in no folder (`--all-folders`)
//   any other text                 the one folder whose name equals it, compared by the helper after NFC, exactly
//
// The process's own variable first (a value of spaces only counts as unset), then the workspace's .env: the last
// `VOICE_MEMOS_FOLDER=` line, `export ` allowed in front, spaces allowed around the `=`, one pair of matching quotes
// taken off, then the value trimmed of surrounding spaces (`=" Meetings "` is `Meetings`, `=* ` is `*`); a quote
// inside a name kept. An empty value, or no line, is null (the default, Meetings).
import fs from "node:fs"
import path from "node:path"

export const FOLDER_SETTING = "VOICE_MEMOS_FOLDER"
/** The folder read when the setting is unset or empty. */
export const DEFAULT_FOLDER = "Meetings"
/** The setting's value for every folder; node passes `--all-folders` for it, never `--folder *`. */
export const EVERY_FOLDER = "*"
/** The longest name the helper takes, in Unicode scalars (spec 23.2). */
export const MAX_FOLDER_NAME = 255

type Env = Record<string, string | undefined>

/**
 * The value of one .env line when it sets `setting`; undefined for any other line, null for an empty value. The one
 * parser of the package's .env settings (VOICE_MEMOS_FOLDER, VOICE_MEMOS_PERSONAL_MARKER).
 */
export function settingLine(setting: string, line: string): string | null | undefined {
  const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line)
  if (!m || m[1] !== setting) return undefined
  let v = m[2].trim()
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) v = v.slice(1, -1).trim()
  return v === "" ? null : v
}

/** The value of one .env line when it sets VOICE_MEMOS_FOLDER; undefined for any other line, null for an empty value. */
export const folderLine = (line: string): string | null | undefined => settingLine(FOLDER_SETTING, line)

/**
 * The last line of the workspace's .env that sets `setting`: its value, null when that line's value is empty,
 * undefined when no line sets it (or there is no .env, or no workspace).
 */
export function envFileSetting(root: string | null | undefined, setting: string): string | null | undefined {
  if (!root) return undefined
  let text: string
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8").replace(/^\uFEFF/, "")
  } catch {
    return undefined
  }
  let value: string | null | undefined = undefined
  for (const line of text.split(/\r?\n/)) {
    const v = settingLine(setting, line)
    if (v !== undefined) value = v
  }
  return value
}

/** VOICE_MEMOS_FOLDER: the process's own variable first, then the workspace's .env; null when neither sets it. */
export function folderSetting({ env, root }: { env: Env; root: string | null | undefined }): string | null {
  const own = env[FOLDER_SETTING]?.trim()
  if (own) return own
  return envFileFolder(root)
}

/** The workspace's .env line alone; null when it sets none. */
export function envFileFolder(root: string | null | undefined): string | null {
  return envFileSetting(root, FOLDER_SETTING) ?? null
}

/** The folder the package reads for this workspace: the setting, else Meetings. `*` is every folder. */
export function chosenFolder(o: { env: Env; root: string | null | undefined }): string {
  return folderSetting(o) ?? DEFAULT_FOLDER
}

export const isEveryFolder = (folder: string) => folder === EVERY_FOLDER

/** Whether two settings choose the same scope: `*` only equals `*`; names are compared after NFC, exactly. */
export const sameFolder = (a: string, b: string) => a.normalize("NFC") === b.normalize("NFC")

/** A name the helper takes: 1 to 255 scalars, no control character (general category Cc). `*` is always good. */
export function validFolderName(folder: string): boolean {
  if (isEveryFolder(folder)) return true
  const n = [...folder].length
  return n >= 1 && n <= MAX_FOLDER_NAME && !/\p{Cc}/u.test(folder)
}

/** The helper's arguments for a setting: `--all-folders` for `*`, else `--folder <name>`. */
export const helperFolderArgs = (folder: string): string[] =>
  isEveryFolder(folder) ? ["--all-folders"] : ["--folder", folder]

/** How a line names the folder (spec 23.4): `Meetings`, `<name>`, or `every folder`. Never a memo's title. */
export const describeFolder = (folder: string) => (isEveryFolder(folder) ? "every folder" : folder)

/** The folder as the doctor's row and `setup` name it: `(default)` after Meetings when the setting is unset. */
export const describeSetting = (setting: string | null) =>
  setting === null ? `${DEFAULT_FOLDER} (default)` : describeFolder(setting)

/** What `setup`, `auto status` and the doctor say when the store holds a folder named `*` (spec 23.1). */
export const STAR_FOLDER_LINE = "a folder named * exists; * means every folder"

/**
 * The count-free line of spec 23.4 when the agent reads another folder than the setting says (the agent cannot read
 * .env, so `auto on` recorded its folder in auto.json); null when they agree or the agent has none.
 */
export function folderMismatch(agentFolder: string | null | undefined, setting: string): string | null {
  if (agentFolder == null || sameFolder(agentFolder, setting)) return null
  return `automatic intake reads ${describeFolder(agentFolder)}; .env says ${describeFolder(setting)}: npx dt-voice-memos auto on, to change it`
}
