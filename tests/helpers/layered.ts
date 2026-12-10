// FIXTURES FOR THE LAYERED READERS (cr-dt-012). A throwaway workspace with first-party modules installed the npm
// way and compiled, a user env file in a home of its own under DT_TEST_HOME, and the environment a spawned reader
// runs with: that home, and every key the readers read blanked, so a value exported in the developer's shell can
// never answer for a layer (an empty value is unset — ENV D4).
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { virginWorkspace, installPacked, closure, editPkg, run } from "./workspace.ts"
import { tempHome, writeUserEnv } from "./tempHome.ts"

/** Every key a cr-dt-012 module reader reads: blanked in a spawned reader's environment. */
export const READER_KEYS = [
  "INBOX_FOLDERS",
  "FILES_FOLDER",
  "REPOS_FOLDER",
  "TRANSCRIPTION_HOME",
  "TRANSCRIPTION_LANGUAGE",
  "HF_HUB_OFFLINE",
  "WORK_CALENDARS",
  "GOOGLE_CLIENT_SECRET_PATH",
  "WORKSPACE_MCP_CREDENTIALS_DIR",
  "LINKEDIN_USER_AGENT",
  "VOICE_MEMOS_FOLDER",
  "VOICE_MEMOS_PERSONAL_MARKER",
  "VOICE_MEMOS_STORE",
  "VOICE_MEMOS_STATE",
  "VOICE_MEMOS_INBOX",
  "VOICE_MEMOS_HELPER_DIR",
  "VOICE_MEMOS_VIA_HELPER",
  "ASANA_PAT",
  "DT_WORKSPACE",
]

/**
 * A workspace with `modules` (and their dependencies) installed the npm way and compiled. Its `.env` is `env`
 * alone (none of the reader keys unless given), and `dropVars` are taken out of its `dreamteamer.vars`.
 */
export function layeredWorkspace(modules: string[], { env = "", dropVars = [] as string[] } = {}): string {
  const root = virginWorkspace()
  editPkg(root, pkg => {
    pkg.dreamteamer.vars = (pkg.dreamteamer.vars ?? []).filter((v: string) => !dropVars.includes(v))
  })
  fs.appendFileSync(path.join(root, ".gitignore"), ".env\n")
  fs.writeFileSync(path.join(root, ".env"), env)
  // the module scripts find their workspace by its lock file, as a person's installed workspace has one
  if (!fs.existsSync(path.join(root, "package-lock.json")))
    fs.writeFileSync(path.join(root, "package-lock.json"), "{}\n")
  const names = [...new Set(modules.flatMap(m => [...closure(m)]))]
  installPacked(root, names)
  const compiled = run(root, ["compile"], spawnEnv(tempHome("compile-home-")))
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  return root
}

/** A home of its own under DT_TEST_HOME, holding `lines` as its user env file (none when `lines` is null). */
export function userHome(lines: string[] | null): string {
  const home = tempHome("user-")
  if (lines) writeUserEnv(lines.join("\n") + "\n", { ...process.env, HOME: home, USERPROFILE: home })
  return home
}

/** The user env file of a home made by `userHome`. */
export const userFileOf = (home: string) => path.join(home, ".config", "dreamteamer", "env")

/** The environment a spawned reader runs with: the given home, every reader key blanked, then `extra`. */
export function spawnEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...Object.fromEntries(READER_KEYS.map(k => [k, ""])),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"),
    PATH: [path.dirname(process.execPath), process.env.PATH ?? ""].join(path.delimiter),
    ...extra,
  }
}

/** Run `fn` in this process with HOME pointed at `home` and every reader key unset, then put the run's own back. */
export function withHome<T>(home: string, fn: () => T): T {
  const keys = ["HOME", "USERPROFILE", "APPDATA", ...READER_KEYS]
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  for (const k of READER_KEYS) delete process.env[k]
  process.env.HOME = home
  process.env.USERPROFILE = home
  process.env.APPDATA = path.join(home, "AppData", "Roaming")
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
}

/** An executable stand-in in `dir`. */
export function standIn(dir: string, name: string, body: string): string {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, body, { mode: 0o755 })
  return file
}
