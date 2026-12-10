// cr-dt-011-a3-one-row-per-requirement: with uv taken off PATH, `dt doctor` shows uv missing once and ffmpeg
// ready, and no requirement of recordings or connectors-macos sits on two rows. FILES_FOLDER, which the files
// module also reads, is the one requirement on two units, and both rows read the same state.
//
// PATH is a temporary folder of links to every tool the pipeline probes except uv, then /usr/bin and /bin:
// nothing is uninstalled, and a tool this machine lacks gets a stand-in so the rows read the same everywhere.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, tmp, items, doctorRows, cleanupPipeline, type Pipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

const PROBED = ["ffmpeg", "ffprobe", "whisper-cli", "launchctl"]

/** Links to each probed tool but uv, found on the suite's own PATH; a stand-in where this machine has none. */
function pathWithoutUv() {
  const bin = tmp("dtm-a3-bin-")
  for (const tool of PROBED) {
    const found = spawnSync("/usr/bin/which", [tool], { encoding: "utf8" }).stdout.trim()
    if (found) fs.symlinkSync(found, path.join(bin, tool))
    else fs.writeFileSync(path.join(bin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  }
  for (const dir of ["/usr/bin", "/bin"]) assert.ok(!fs.existsSync(path.join(dir, "uv")), `uv sits in ${dir}`)
  return `${bin}:/usr/bin:/bin`
}

/** Each doctor row of the two modules, named by the one requirement it reads. A row this table lacks fails. */
const REQUIREMENT: Record<string, string> = {
  // recordings
  ffmpeg: "ffmpeg",
  uv: "uv",
  ffprobe: "ffprobe",
  "whisper-cli": "whisper-cli",
  "python venv": "transcription-python-env",
  "CPU model": "whisper-model",
  "segmentation model": "diarization-segmentation",
  "embedding model": "diarization-embedding",
  "GPU model": "transcription-gpu-weights",
  "CPU run": "the CPU proof",
  "Recordings archive folder": "FILES_FOLDER",
  "Recordings inbox folders": "INBOX_FOLDERS",
  "Transcription home": "TRANSCRIPTION_HOME",
  "Transcription language": "TRANSCRIPTION_LANGUAGE",
  // connectors-macos (0.4.0, cr-modules-020: the helper ships built, so no compiler, signer or sqlite3 row)
  platform: "macOS",
  tools: "launchctl",
  helper: "voice-memos-helper",
  // the files 0.3.0 and earlier left (found through VOICE_MEMOS_HELPER_DIR and VOICE_MEMOS_STATE), not either setting
  "earlier helper": "what 0.3.0 and earlier left",
  "system protection": "System Integrity Protection",
  "Voice Memos folder": "VOICE_MEMOS_FOLDER",
  "Voice Memos access": "full-disk-access",
  "automatic intake": "automatic intake",
  "intake Mac": "the intake Mac",
  spool: "the spool",
  "Voice Memos personal marker": "VOICE_MEMOS_PERSONAL_MARKER",
  "Voice Memos inbox": "VOICE_MEMOS_INBOX",
  "Voice Memos copy record of 0.3.0 and earlier": "VOICE_MEMOS_STATE",
  "Voice Memos helper folder of 0.3.0 and earlier": "VOICE_MEMOS_HELPER_DIR",
  // files
  FILES_FOLDER: "FILES_FOLDER",
}
const UNITS = ["recordings", "macos-voice-memos", "files"]

function requirementRows(p: Pipeline) {
  const { rows, out, status } = doctorRows(p)
  assert.equal(status, 0, out)
  const ours = rows.filter(r => UNITS.includes(r.unit))
  for (const r of ours)
    assert.ok(r.title in REQUIREMENT, `a doctor row no requirement accounts for: ${r.unit} · ${r.title}`)
  return { ours: ours.map(r => ({ ...r, requirement: REQUIREMENT[r.title] })), out }
}

describe(
  "cr-dt-011 a3: one row per requirement",
  { skip: process.platform !== "darwin" && "the connector's rows are macOS only" },
  () => {
    const p = pipeline(["recordings", "connectors-macos", "files"], { path: pathWithoutUv() })

    test("uv is missing on one row, ffmpeg ready on one, and no requirement of the two modules sits on two rows", () => {
      const { ours, out } = requirementRows(p)
      assert.ok(ours.some(r => r.unit === "recordings") && ours.some(r => r.unit === "macos-voice-memos"), out)
      const uv = ours.filter(r => r.requirement === "uv")
      assert.equal(uv.length, 1, `uv on ${uv.length} rows:\n${out}`)
      assert.equal(uv[0].mark, "⚠", "uv's row is not ok")
      assert.match(uv[0].detail, /uv is not on PATH/)
      const ffmpeg = ours.filter(r => r.requirement === "ffmpeg")
      assert.equal(ffmpeg.length, 1)
      assert.equal(ffmpeg[0].mark, "✔")
      const listed = items(p)
      assert.equal(listed.get("uv")?.state, "missing")
      assert.equal(listed.get("ffmpeg")?.state, "ready")
      const modules = ours.filter(r => r.unit !== "files")
      const twice = [...new Set(modules.map(r => r.requirement))].filter(
        q => modules.filter(r => r.requirement === q).length > 1
      )
      assert.deepEqual(twice, [], `a requirement on two rows:\n${out}`)
    })

    test("FILES_FOLDER is the one requirement on two units, files and recordings, and both rows read the same", () => {
      const states = (q: Pipeline) => {
        const { ours, out } = requirementRows(q)
        const rows = ours.filter(r => r.requirement === "FILES_FOLDER")
        assert.deepEqual(rows.map(r => r.unit).sort(), ["files", "recordings"], out)
        const across = [...new Set(ours.map(r => r.requirement))].filter(
          req => new Set(ours.filter(r => r.requirement === req).map(r => r.unit)).size > 1
        )
        assert.deepEqual(across, ["FILES_FOLDER"], "no other requirement is read by two units")
        return rows.map(r => r.mark)
      }
      assert.deepEqual(states(p), ["✔", "✔"], "the folder exists: both ok")
      // set to a folder that is not there: both blocked (recordings' item reads its unit's check, which judges
      // the folder as files does; code review round 1, cr-dt-011-cr1-files-folder-same-state)
      const envFile = path.join(p.root, ".env")
      const original = fs.readFileSync(envFile, "utf8")
      fs.writeFileSync(
        envFile,
        original.replace(/^FILES_FOLDER=.*$/m, `FILES_FOLDER=${path.join(p.home, "no-such-folder")}`)
      )
      assert.deepEqual(states(p), ["✖", "✖"], "set, but not there: both blocked")
      fs.writeFileSync(envFile, original)
      // unset: both read missing
      fs.writeFileSync(envFile, fs.readFileSync(envFile, "utf8").replace(/^FILES_FOLDER=.*\n/m, ""))
      assert.deepEqual(states(p), ["⚠", "⚠"], "unset: both missing")
    })
  }
)
