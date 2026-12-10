#!/usr/bin/env node
// The transcriber's node entry: reads the keys its env records declare (env/TRANSCRIPTION_HOME,
// env/TRANSCRIPTION_LANGUAGE), and HF_HUB_OFFLINE, which no record declares — each a non-empty process value
// first, then the engine's layered value (this workspace's .env, then the user file: cr-dt-012), never by opening
// .env here — sets UV_PROJECT_ENVIRONMENT from them and only then spawns uv in the compiled skill folder — uv picks
// its environment before Python starts, so the variable cannot be set from inside the Python code. The
// skill's own SKILL.md used to ask every shell for an export line; this file is that line.
//
//   node <this> sync                      uv sync (the venv)
//   node <this> setup [<item>]            uv run python transcribe_meeting.py setup [<item>]: one model, as its
//                                         env item pins it (whisper-model, diarization-segmentation,
//                                         diarization-embedding, transcription-gpu-weights), or the CPU pass's three
//   node <this> verify                    transcribe lib/clip.wav on the CPU; prints the transcript
//   node <this> run <record.md> <audio> … uv run python transcribe_meeting.py run …
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { findWorkspace } from "../lib/findWorkspace.ts"
import { engineFor, NoEngine } from "../lib/engine.ts"

const root = findWorkspace(process.cwd())
if (!root) {
  console.error(
    "✖ not inside a dreamteamer workspace (no package.json with its package-lock.json above here) — run from the workspace root"
  )
  process.exit(2)
}
/** The keys the transcriber's Python reads, each passed to uv from the first layer that holds it: every key record
 *  of recordings' `env-items/` the transcribing skill needs (the record's id is its key), and HF_HUB_OFFLINE. */
const KEYS = ["TRANSCRIPTION_HOME", "TRANSCRIPTION_LANGUAGE", "HF_HUB_OFFLINE"]
const env: NodeJS.ProcessEnv = { ...process.env }
try {
  const layered = engineFor(root).layeredEnv({ root }, process.env)
  for (const key of KEYS) {
    const own = process.env[key]
    if (own !== undefined && own.trim() !== "") continue
    const held = layered.get(key)?.value
    if (held !== undefined) env[key] = held
    else delete env[key]
  }
} catch (e) {
  if (!(e instanceof NoEngine)) throw e
  console.error(`✖ ${e.message} — the transcriber reads its settings through the engine; nothing was run`)
  process.exit(1)
}
const home =
  env.TRANSCRIPTION_HOME && env.TRANSCRIPTION_HOME.trim()
    ? path.resolve(env.TRANSCRIPTION_HOME.replace(/^~(?=$|\/)/, os.homedir()))
    : path.join(os.homedir(), ".cache", "dreamteamer", "transcription")
env.TRANSCRIPTION_HOME = home
env.UV_PROJECT_ENVIRONMENT = path.join(home, "venv")
const skill = path.join(root, ".dreamteamer", "skills", "transcribing-recordings")
if (!fs.existsSync(path.join(skill, "transcribe_meeting.py"))) {
  console.error(`✖ the transcribing-recordings skill is not compiled at ${path.relative(root, skill)} — dt compile`)
  process.exit(1)
}
/** The downloads the skill makes, each named by the id of the env item that pins it. */
const DOWNLOADS = ["whisper-model", "diarization-segmentation", "diarization-embedding", "transcription-gpu-weights"]
const uv = (args: string[]) => spawnSync("uv", args, { cwd: skill, env, stdio: "inherit" })
const [verb, ...rest] = process.argv.slice(2)
let r
if (verb === "sync") r = uv(["sync"])
else if (verb === "setup" && rest.length <= 1 && (!rest[0] || DOWNLOADS.includes(rest[0])))
  r = uv(["run", "python", "transcribe_meeting.py", "setup", ...rest])
else if (verb === "run") r = uv(["run", "python", "transcribe_meeting.py", "run", ...rest])
else if (verb === "verify") {
  // a throwaway recording record in a temp folder, the shipped clip, the CPU engine; the transcript is
  // read back off the record and printed — the unit keeps it as the receipt
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dt-recordings-verify-"))
  const record = path.join(dir, "clip.recording.md")
  fs.writeFileSync(record, "---\nname: synthetic clip\ndate: 2026-01-01\n---\n")
  const clip = fileURLToPath(new URL("../lib/clip.wav", import.meta.url))
  const p = spawnSync(
    "uv",
    [
      "run",
      "python",
      "transcribe_meeting.py",
      "run",
      record,
      clip,
      "--engine",
      "cpu",
      "--language",
      "en",
      "--speakers",
      "1",
    ],
    { cwd: skill, env, encoding: "utf8" }
  )
  if (p.status !== 0) {
    process.stderr.write(p.stderr ?? "")
    process.exit(p.status ?? 1)
  }
  const text = fs.readFileSync(record, "utf8")
  const body =
    text
      .split(/\n---\n/)
      .slice(1)
      .join("\n---\n")
      .trim() || text
  process.stdout.write(body.replace(/\s+/g, " ").trim() + "\n")
  fs.rmSync(dir, { recursive: true, force: true })
  r = { status: 0 }
} else {
  console.error(
    `usage: dreamteamer run @dreamteamer/recordings transcribe sync | setup [${DOWNLOADS.join(" | ")}] | verify | run <record.md> <audio> [--engine …] [--language …] [--speakers N]`
  )
  process.exit(2)
}
process.exit(r.status ?? 1)
