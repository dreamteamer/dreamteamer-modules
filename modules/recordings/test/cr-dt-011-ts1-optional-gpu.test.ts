// cr-dt-011 test-stage fix pass, issue "on Apple Silicon without whisper-cli the recordings status line counts the
// optional GPU items as missing": an optional item never counts as missing in its unit's status fold. On Apple
// Silicon without whisper-cli, and without the GPU pass's weights, the two optional GPU-pass rows (whisper-cli and
// the GPU model) never read ready and never hold the recordings line back; the CPU pass's own rows still do.
// whisper-cli is a precondition of download-gpu-weights, so it is a split unit check its item names (ESI D8).
//
// The unit half runs on any machine (the machine is passed in); the engine half spawns the candidate `dt` in a
// throwaway workspace and HOME under the system temp folder, and runs only where the GPU pass can: Apple Silicon.
// Stand-in tools only; nothing is set up, nothing is fetched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { inspect, plan, readPins } from "../lib/recordingsSetup.ts"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, items, doctorRows, appleSilicon, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)
const made: string[] = []
after(() => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })))
const tmp = (p: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))
  made.push(d)
  return d
}

const SILICON = { platform: "darwin", arch: "arm64" }
const INTEL = { platform: "darwin", arch: "x64" }
const OPTIONAL = ["recordings.whisper-cli", "recordings.gpu-weights"]
const COUNTED = ["missing", "unverified", "blocked"]
const GGML = path.join("models", "whisper-ggml", "ggml-ivrit-large-v3-turbo.bin")

function machine(tools: string[]) {
  const root = tmp("dtm-ts1-root-")
  const home = tmp("dtm-ts1-home-")
  fs.mkdirSync(path.join(home, "venv", "bin"), { recursive: true })
  fs.writeFileSync(path.join(home, "venv", "bin", "python"), "")
  const ctx = {
    root,
    env: { PATH: `${standIns(tools)}:/usr/bin:/bin`, TRANSCRIPTION_HOME: home },
    receiptDir: path.join(root, ".dreamteamer", "setup", "recordings"),
  }
  return { ctx, home }
}
const rows = (ctx: any, m: any) => Object.fromEntries(inspect(ctx, m).checks.map(c => [c.id, c]))
const action = (ctx: any, m: any, id: string) => (plan(ctx, {}, m) as any).actions.find((a: any) => a.id === id)

describe("cr-dt-011 ts1 optional-gpu: the unit's optional GPU-pass rows never count as missing", () => {
  test("cr-dt-011 ts1 optional-gpu: Apple Silicon without whisper-cli or the weights: both rows read neither ready nor counted, and say why", () => {
    const { ctx } = machine(["uv", "ffmpeg"])
    const r = rows(ctx, SILICON)
    for (const id of OPTIONAL) {
      assert.ok(r[id], `${id} has a row on Apple Silicon`)
      assert.notEqual(r[id].status, "ready", `${id} never reads ready while it is not there`)
      assert.ok(!COUNTED.includes(r[id].status), `${id} counts in the fold: ${r[id].status} — ${r[id].detail}`)
      assert.match(r[id].detail, /optional/, `${id}'s detail says it is optional`)
      assert.ok(r[id].fix, `${id} still names its fix`)
    }
    assert.match(r["recordings.whisper-cli"].detail, /not on PATH/)
    assert.match(r["recordings.whisper-cli"].fix, /brew install whisper-cpp/)
    assert.match(r["recordings.gpu-weights"].detail, /not downloaded/)
    // the CPU pass's own rows still count
    assert.equal(r["recordings.cpu-run"].status, "unverified")
    const gpu = action(ctx, SILICON, "download-gpu-weights")
    assert.equal(gpu.state, "blocked", "the weights still wait on whisper-cli")
    assert.match(gpu.reason, /whisper-cli must be on PATH first/)
  })

  test("cr-dt-011 ts1 optional-gpu: with whisper-cli, it reads ready; the weights not there are still fetched, never read done", () => {
    const { ctx, home } = machine(["uv", "ffmpeg", "whisper-cli"])
    const r = rows(ctx, SILICON)
    assert.equal(r["recordings.whisper-cli"].status, "ready")
    assert.equal(r["recordings.whisper-cli"].detail, "on PATH")
    assert.ok(!COUNTED.includes(r["recordings.gpu-weights"].status))
    assert.notEqual(r["recordings.gpu-weights"].status, "ready")
    assert.equal(action(ctx, SILICON, "download-gpu-weights").state, "ready", "not there: the download is offered")
    fs.mkdirSync(path.dirname(path.join(home, GGML)), { recursive: true })
    fs.writeFileSync(path.join(home, GGML), "")
    fs.truncateSync(path.join(home, GGML), readPins()["gpu-weights"].size)
    assert.equal(rows(ctx, SILICON)["recordings.gpu-weights"].detail, "the pinned weights are on disk")
    assert.equal(action(ctx, SILICON, "download-gpu-weights").state, "done", "whole at its size: done")
  })

  test("cr-dt-011 ts1 optional-gpu: off Apple Silicon neither row is there (their items read not needed here)", () => {
    const { ctx } = machine(["uv", "ffmpeg"])
    const r = rows(ctx, INTEL)
    for (const id of OPTIONAL) assert.equal(r[id], undefined, `${id} has a row off Apple Silicon`)
    assert.equal(action(ctx, INTEL, "download-gpu-weights"), undefined)
  })
})

describe(
  "cr-dt-011 ts1 optional-gpu: through the engine, the status line does not count them",
  { skip: !appleSilicon && "the GPU pass's items are needed only on Apple Silicon" },
  () => {
    const p = pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin` })

    test("cr-dt-011 ts1 optional-gpu: dt status counts neither whisper-cli nor the GPU model", () => {
      const r = dt(p, ["status"])
      assert.equal(r.status, 0, r.stderr)
      const line = r.stdout.split("\n").find(l => /^\s+recordings\s/.test(l))
      assert.ok(line, r.stdout)
      assert.match(line, /^\s+recordings\s+configured\s/, "the CPU pass still has work to show")
      assert.match(line, /CPU model missing/, "a required row still counts")
      assert.doesNotMatch(line, /whisper-cli|GPU/i, line)
    })

    test("cr-dt-011 ts1 optional-gpu: their items read neither ready nor counted, and dt doctor shows each once", () => {
      const all = items(p)
      for (const id of ["recordings/whisper-cli", "recordings/gpu-weights"]) {
        const it = all.get(id)
        assert.ok(it, id)
        assert.notEqual(it.state, "ready", `${id}: ${it.state} — ${it.detail}`)
        assert.ok(!COUNTED.includes(it.state), `${id}: ${it.state} — ${it.detail}`)
        assert.match(
          it.next,
          new RegExp(`dt setup recordings --item ${id.split("/")[1]}`),
          "/setup:run is still offered"
        )
      }
      const { rows: shown, out } = doctorRows(p)
      for (const title of ["whisper-cli", "GPU model"])
        assert.equal(shown.filter(r => r.unit === "recordings" && r.title === title).length, 1, out)
    })
  }
)
