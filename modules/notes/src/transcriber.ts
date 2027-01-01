// The offline transcriber of @dreamteamer/recordings, run where it is installed: from the compiled skill when that
// module is on, else from the package's own folder, so a workspace can switch the module off and keep the transcriber.
// A run downloads nothing. It is handed a throwaway record with no title, and what it wrote there is read back.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { spawnSync } from "node:child_process"
import { dt } from "./engine.ts"
import type { Fields } from "../lib/import.ts"
import { split } from "../lib/transcript.ts"
import { onPath, workspaceKey } from "./files.ts"
import type { Settings } from "./settings.ts"

const SCRIPT = "transcribe_meeting.py"
const FOLDERS = [
  ".dreamteamer/skills/transcribing-recordings",
  "node_modules/@dreamteamer/recordings/dist/skills/transcribing-recordings",
]
export const folderOf = (root: string) =>
  FOLDERS.map(f => path.join(root, f)).find(f => fs.existsSync(path.join(f, SCRIPT))) ?? null

const filled = (dir: string) => fs.existsSync(dir) && fs.readdirSync(dir).some(f => !f.startsWith("."))

/** What stops this machine from transcribing, as the one line that fixes it; null when it is ready. */
export function notReady(root: string, s: Settings): string | null {
  if (!folderOf(root))
    return "the transcriber is not installed: npm install @dreamteamer/recordings (the README says how to use it without its collections)"
  for (const tool of ["uv", "ffmpeg"]) if (!onPath(tool)) return `${tool} is not on PATH: install it`
  if (s.language && !["auto", "he", "en"].includes(s.language)) return "TRANSCRIPTION_LANGUAGE is not auto, he or en"
  const models = path.join(s.transcriptionHome, "models")
  const ready =
    fs.existsSync(path.join(s.transcriptionHome, "venv")) &&
    ["segmentation.onnx", "embedding.onnx"].every(f => fs.existsSync(path.join(models, "diarization", f))) &&
    (filled(path.join(models, "whisper-ct2")) || filled(path.join(models, "whisper-ggml")))
  return ready ? null : "its models are not on this machine: dt notes transcriber setup"
}

const environment = (s: Settings, offline: boolean): NodeJS.ProcessEnv => ({
  ...process.env,
  TRANSCRIPTION_HOME: s.transcriptionHome,
  ...(s.language ? { TRANSCRIPTION_LANGUAGE: s.language } : {}),
  UV_PROJECT_ENVIRONMENT: path.join(s.transcriptionHome, "venv"),
  PYTHONDONTWRITEBYTECODE: "1",
  ...(offline ? { UV_OFFLINE: "1", HF_HUB_OFFLINE: "1" } : {}),
})

const asrFolder = (s: Settings) => path.join(s.transcriptionHome, "asr")

/** Remove what a run of this workspace left when it was killed: its throwaway record and its raw output, both of which
 *  hold words of a transcript. Called under the workspace's lock, so nothing of a live run is there. */
export function sweep(root: string, s: Settings): void {
  for (const [dir, prefix] of [
    [os.tmpdir(), `dt-notes-${workspaceKey(root)}-`],
    [asrFolder(s), `note-${workspaceKey(root)}-`],
  ]) {
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir))
      if (f.startsWith(prefix)) fs.rmSync(path.join(dir, f), { recursive: true, force: true })
  }
}

export type Transcribed = { info: Fields; section: string } | { failed: "no words" | "the transcriber stopped" }

/** Transcribe one file. `no words` says the audio gave nothing; `the transcriber stopped` says nothing about the audio. */
export function transcribe(
  root: string,
  s: Settings,
  audio: string,
  { speakers, language }: { speakers: number; language?: string }
): Transcribed {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dt-notes-${workspaceKey(root)}-`))
  // the transcriber names its raw output by the record's file name, so that name says nothing about the Note
  const name = `note-${workspaceKey(root)}-${randomBytes(8).toString("hex")}`
  try {
    const record = path.join(dir, `${name}.note.md`)
    fs.writeFileSync(record, "---\nname: recording\norigin: audio\n---\n")
    const r = spawnSync(
      "uv",
      [
        "run", "--no-sync", "python", SCRIPT, "run", record, audio, "--speakers", String(speakers),
        ...(language ? ["--language", language] : []),
      ], // prettier-ignore
      { cwd: folderOf(root), env: environment(s, true), encoding: "utf8", maxBuffer: 1 << 26 }
    )
    // what it prints can name the file, so nothing of it is shown
    if (r.status !== 0) return { failed: "the transcriber stopped" }
    const read = dt.parseRecordText(fs.readFileSync(record, "utf8"), undefined, "content") as Fields
    const { section } = split(read.content)
    if (!read.transcription || !section.replace(/^## Transcript[ \t]*$/m, "").trim()) return { failed: "no words" }
    return { info: read.transcription, section }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(path.join(asrFolder(s), `${name}.asr.json`), { force: true })
  }
}

/** Prepare this machine: the Python environment, then the models. The sizes are printed before a person says yes. */
export function setup(root: string, s: Settings, yes: boolean): number {
  const folder = folderOf(root)
  if (!folder) {
    console.error(`✖ ${notReady(root, s)}`)
    return 1
  }
  for (const tool of ["uv", "ffmpeg"])
    if (!onPath(tool)) {
      console.error(`✖ ${tool} is not on PATH: install it first`)
      return 1
    }
  let bytes = 0
  try {
    const pins = JSON.parse(fs.readFileSync(path.join(folder, "pins.json"), "utf8")) as Record<
      string,
      { size?: number }
    >
    for (const p of Object.values(pins)) bytes += Number(p.size ?? 0)
  } catch {
    /* a folder with no pins file states no size */
  }
  console.log(
    `the transcriber's Python environment and models${bytes ? `, up to ${(bytes / 1e9).toFixed(1)} GB of downloads` : ""}, into ${s.transcriptionHome}`
  )
  if (!yes) {
    console.log("nothing was downloaded; run it again with --yes")
    return 0
  }
  for (const args of [["sync"], ["run", "python", SCRIPT, "setup"]]) {
    const r = spawnSync("uv", args, { cwd: folder, env: environment(s, false), stdio: "inherit" })
    if (r.status !== 0) return r.status ?? 1
  }
  return 0
}
