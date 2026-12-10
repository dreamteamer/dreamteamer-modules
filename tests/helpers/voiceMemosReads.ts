// WHAT CONNECTORS-MACOS READS, AS INSTALLED (0.4.0, cr-modules-020). 0.3.0's shell tool read its keys and copied
// from a store it was pointed at; 0.4.0 copies only through its frozen helper, started by launchd, which no suite
// runs against a person's Voice Memos. So a test that proves which layer a key is read from asks the package's own
// readers instead — the ones the step, setup, `auto on` and the doctor share (dist/lib/voiceMemos/) — in a child
// node started in the workspace with the environment the test gives, and reads what each one answered.
import assert from "node:assert/strict"
import path from "node:path"
import { spawnSync } from "node:child_process"

export interface VoiceMemosReads {
  /** chosenFolder: VOICE_MEMOS_FOLDER, or Meetings */
  folder: string
  /** personalMarker: VOICE_MEMOS_PERSONAL_MARKER, or Personal; null when the reader refused it */
  marker: string | null
  /** inboxRoot: VOICE_MEMOS_INBOX, else INBOX_FOLDERS' first root */
  inbox: string | null
  /** findLegacy: 0.3.0's and earlier lists (VOICE_MEMOS_STATE) and helpers (VOICE_MEMOS_HELPER_DIR) it found */
  lists: string[]
  helpers: string[]
}

/** The child's answer, or its exit and output when it did not answer (no engine, say). */
export function voiceMemosReadsRaw(
  pkgDir: string,
  root: string,
  env: Record<string, string>,
  home = env.HOME ?? ""
): { status: number | null; stdout: string; stderr: string } {
  const lib = path.join(pkgDir, "dist", "lib", "voiceMemos")
  const at = (f: string) => JSON.stringify(path.join(lib, f))
  const script = `
const { chosenFolder } = await import(${at("folder.js")})
const { personalMarker } = await import(${at("personal.js")})
const { inboxRoot } = await import(${at("filing.js")})
const { findLegacy } = await import(${at("legacy.js")})
const env = process.env, root = process.cwd()
let marker = null
try { marker = personalMarker(env, root) } catch (e) { if (e.constructor.name === "NoEngine") throw e }
const legacy = findLegacy({ env, root, home: ${JSON.stringify(home)} })
console.log(JSON.stringify({
  folder: chosenFolder({ env, root }), marker, inbox: inboxRoot({ env, root }),
  lists: legacy.lists.map(f => f.path), helpers: legacy.helpers.map(f => f.path),
}))`
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, encoding: "utf8", env })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

export function voiceMemosReads(
  pkgDir: string,
  root: string,
  env: Record<string, string>,
  home?: string
): VoiceMemosReads {
  const r = voiceMemosReadsRaw(pkgDir, root, env, home)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  return JSON.parse(r.stdout)
}
