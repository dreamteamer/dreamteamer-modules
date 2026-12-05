// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h2-intel-and-no-whisper-cli).
//
// The evaluation on darwin/x64 (process.arch set to x64 by a preload in the dt process: no machine change), and on
// darwin/arm64 with a PATH that has no whisper-cli (a fixture PATH): the GPU-pass items never read ready, the CPU
// pass plans as it does with whisper-cli on arm64, and the recordings status line does not count the optional
// items as missing. Written by the test stage from the record's steps and expected; the builder never read it.
//
// Nothing here runs `dt setup` with --allow or --authorize, performs a grant, or fetches a model.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../helpers/workspace.ts"
import { pipeline, tmp, dt, standIns, cleanupPipeline, type Pipeline } from "../../modules/recordings/test/pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** `dt list env --json`, read here and not through pipeline.ts, keyed by the record's bare id (`FILES_FOLDER`). */
function envItems(p: Pipeline): Map<string, Record<string, any>> {
  const r = dt(p, ["list", "env", "--json"])
  assert.equal(r.status, 0, r.stderr)
  return new Map(JSON.parse(r.stdout).map((i: Record<string, any>) => [String(i.id).replace(/^env\//, ""), i]))
}

const darwin = process.platform === "darwin"

function read(p: Pipeline, extra: Record<string, string> = {}) {
  const q = { ...p, env: { ...p.env, ...extra } }
  const list = envItems(q)
  const status = dt(q, ["status"])
  assert.equal(status.status, 0, status.stderr)
  const setup = dt(q, ["setup", "recordings", "--no-input", "--json"])
  assert.equal(setup.status, 0, setup.stderr)
  const unit = JSON.parse(setup.stdout).units.find((u: any) => u.id === "recordings")
  const line = status.stdout.split("\n").find(l => /^ {2}recordings\s/.test(l)) ?? ""
  return { list, line, pending: unit?.pending ?? [] }
}
/** The CPU pass's actions and their state: the downloads of the CPU model and diarization files, the venv, the verify. */
const cpuPlan = (pending: any[]) =>
  pending
    .filter(a => !/gpu|whisper-cli/.test(a.id))
    .map(a => `${a.id}:${a.state ?? ""}`)
    .sort()

test(
  "cr-dt-011 hm2-intel-and-no-whisper-cli: on x64 and on arm64 without whisper-cli the GPU items never read ready and the CPU pass plans as before",
  { skip: !darwin && "darwin only" },
  () => {
    const withCli = pipeline(["recordings"], {
      path: `${standIns(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin`,
    })
    const noCliPath = `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin`
    for (const d of ["/usr/bin", "/bin"])
      assert.ok(!fs.existsSync(path.join(d, "whisper-cli")), `whisper-cli sits in ${d}`)

    const preload = path.join(tmp("dtm-hm2-"), "arch-x64.mjs")
    fs.writeFileSync(preload, 'Object.defineProperty(process, "arch", { value: "x64" })\n')
    const x64 = { NODE_OPTIONS: `--import ${preload}` }
    const arm64 = { NODE_OPTIONS: `--import ${path.join(path.dirname(preload), "arch-arm64.mjs")}` }
    fs.writeFileSync(arm64.NODE_OPTIONS.slice(9), 'Object.defineProperty(process, "arch", { value: "arm64" })\n')

    const base = read(withCli, arm64)
    const intel = read(withCli, { ...x64, PATH: noCliPath })
    const noCli = read(withCli, { ...arm64, PATH: noCliPath })

    // x64: both GPU-pass items are not needed here
    assert.equal(intel.list.get("whisper-cli")?.state, "not-needed-here")
    assert.equal(intel.list.get("transcription-gpu-weights")?.state, "not-needed-here")
    // arm64 without whisper-cli: whisper-cli missing, the GPU weights not ready
    assert.equal(noCli.list.get("whisper-cli")?.state, "missing")
    assert.notEqual(noCli.list.get("transcription-gpu-weights")?.state, "ready")
    for (const [what, r] of [
      ["x64", intel],
      ["arm64 without whisper-cli", noCli],
    ] as const) {
      assert.deepEqual(
        cpuPlan(r.pending),
        cpuPlan(base.pending),
        `${what}: the CPU pass plans as on arm64 with whisper-cli`
      )
      assert.ok(
        cpuPlan(r.pending).some(a => a.startsWith("download-whisper-model")),
        `${what}: the CPU model download is planned`
      )
      assert.doesNotMatch(
        r.line,
        /whisper-cli missing|GPU[^·]*missing/i,
        `${what}: the status line counts an optional GPU item as missing: ${r.line}`
      )
    }
  }
)
