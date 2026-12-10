// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h3-partial-and-wrong-revision).
//
// Under a synthetic TRANSCRIPTION_HOME (the default one, under the run's own temp HOME): a truncated embedding
// file, a segmentation file with other bytes, and a CT2 folder holding a model.bin from another revision. Each
// item reads missing or blocked with a reason, never ready (nor configured: on disk, not the pinned file); each
// per-file download action is pending; verify-cpu stays gated. Written by the test stage from the record's steps
// and expected; the builder never read it.
//
// Nothing here runs `dt setup` with --allow or --authorize, performs a grant, or fetches a model.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../helpers/workspace.ts"
import {
  pipeline,
  doctorRows,
  dt,
  standIns,
  cleanupPipeline,
  type Pipeline,
} from "../../modules/recordings/test/pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** `dt list env --json`, read here and not through pipeline.ts, keyed by the record's bare id (`FILES_FOLDER`). */
function envItems(p: Pipeline): Map<string, Record<string, any>> {
  const r = dt(p, ["list", "env", "--json"])
  assert.equal(r.status, 0, r.stderr)
  return new Map(JSON.parse(r.stdout).map((i: Record<string, any>) => [String(i.id).replace(/^env\//, ""), i]))
}

const PINS = JSON.parse(
  fs.readFileSync(
    path.join(
      import.meta.dirname,
      "..",
      "..",
      "modules",
      "recordings",
      "dist",
      "skills",
      "transcribing-recordings",
      "pins.json"
    ),
    "utf8"
  )
)

test("cr-dt-011 hm3-partial-and-wrong-revision: partial and other-revision model files never read ready and their downloads are offered again", () => {
  const p = pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin` })
  const home = path.join(p.home, ".cache", "dreamteamer", "transcription")
  fs.mkdirSync(path.join(home, "venv", "bin"), { recursive: true })
  fs.writeFileSync(path.join(home, "venv", "bin", "python"), "", { mode: 0o755 })
  const dia = path.join(home, "models", "diarization")
  fs.mkdirSync(dia, { recursive: true })
  // a truncated embedding file, beside the pin file a whole download would have left
  const emb = PINS["diarization-embedding"]
  fs.writeFileSync(path.join(dia, "embedding.onnx"), Buffer.alloc(1024, 7))
  fs.writeFileSync(path.join(dia, "embedding.onnx.pin"), emb.checksum ?? emb.revision)
  // a segmentation file with other bytes, and a pin of another release
  fs.writeFileSync(path.join(dia, "segmentation.onnx"), "synthetic other bytes\n")
  fs.writeFileSync(path.join(dia, "segmentation.onnx.pin"), "release some-other-release")
  // a CT2 folder whose model.bin is from another revision
  const cpu = PINS["whisper-model"]
  const repo = `models--${cpu.source.replace(/^huggingface\.co\//, "").replace("/", "--")}`
  const other = path.join(home, "models", "whisper-ct2", repo, "snapshots", "0".repeat(40))
  fs.mkdirSync(other, { recursive: true })
  fs.writeFileSync(path.join(other, "model.bin"), "synthetic model bytes\n")

  const listed = envItems(p)
  const doc = doctorRows(p)
  const setup = dt(p, ["setup", "recordings", "--no-input", "--json"])
  assert.equal(setup.status, 0, setup.stderr)
  const pending = JSON.parse(setup.stdout).units.find((u: any) => u.id === "recordings").pending

  for (const name of ["diarization-embedding", "diarization-segmentation", "whisper-model"]) {
    const it = listed.get(name)
    assert.ok(["missing", "blocked"].includes(it?.state), `${name} reads ${it?.state} (${it?.detail})`)
    assert.ok(String(it?.detail ?? "").length > 0, `${name}: a reason`)
    const action = pending.find((a: any) => a.id === `download-${name}`)
    assert.ok(action, `download-${name} is pending again:\n${setup.stdout}`)
    assert.notEqual(action.state, "done", `download-${name} reads done`)
  }
  const verify = pending.find((a: any) => a.id === "verify-cpu")
  assert.ok(verify, "verify-cpu is listed")
  assert.equal(verify.state, "blocked", `verify-cpu stays gated: ${JSON.stringify(verify)}`)
  // the doctor rows of the three items under test, not every row titled "model" (the optional GPU model is not one)
  const three = doc.rows.filter(r => r.unit === "recordings" && /^(CPU|segmentation|embedding) model$/.test(r.title))
  assert.equal(three.length, 3, `dt doctor shows a row for each of the three items:\n${doc.out}`)
  const ready = three.filter(r => r.mark === "✔")
  assert.deepEqual(ready, [], doc.out)
})
