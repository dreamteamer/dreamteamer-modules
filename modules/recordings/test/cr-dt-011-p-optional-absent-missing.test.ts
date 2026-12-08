// cr-dt-011-p-optional-absent-missing (ESI Q12, plan 2 Task 8): with the engine's fold skipping an absent optional
// item that has no default, the GPU pass's two optional requirements read what they are when they are not there:
// `missing`. whisper-cli and the transcription GPU weights read missing on their rows and in `dt list env`, the
// recordings status line does not count them, and `dt doctor` shows no tick beside them. The `configured`
// workaround of the test-stage fix pass is gone.
//
// The unit part forces darwin/arm64 through recordings' own seam, the `Machine` argument `inspect` and `plan` take
// (the engine's setup context carries no platform), so it reads the same on any host. The engine part spawns the
// candidate `dt`, which reads the items' os and arch from the host itself: it runs on a darwin/arm64 host;
// anywhere else it skips, naming the host. A throwaway workspace and HOME under the system temp folder; stand-in tools only;
// nothing is set up, nothing is fetched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { inspect, plan } from "../lib/recordingsSetup.ts"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, items, doctorRows, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)
const made: string[] = []
after(() => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })))
const tmp = (p: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))
  made.push(d)
  return d
}

/** recordings' own platform seam: what `inspect` and `plan` read in place of process.platform and process.arch. */
const SILICON = { platform: "darwin", arch: "arm64" }
const HOST_IS_SILICON = process.platform === "darwin" && process.arch === "arm64"

function machine(tools: string[]) {
  const root = tmp("dtm-oam-root-")
  const home = tmp("dtm-oam-home-")
  fs.mkdirSync(path.join(home, "venv", "bin"), { recursive: true })
  fs.writeFileSync(path.join(home, "venv", "bin", "python"), "")
  return {
    root,
    env: { PATH: `${standIns(tools)}:/usr/bin:/bin`, TRANSCRIPTION_HOME: home },
    receiptDir: path.join(root, ".dreamteamer", "setup", "recordings"),
  }
}
const rows = (ctx: any) => Object.fromEntries(inspect(ctx, SILICON).checks.map(c => [c.id, c]))

describe("cr-dt-011 p-optional-absent-missing: the unit, forced to darwin/arm64", () => {
  test("cr-dt-011 p-optional-absent-missing: without whisper-cli or the weights, both rows read missing, with their fixes", () => {
    const r = rows(machine(["uv", "ffmpeg"]))
    assert.equal(r["recordings.whisper-cli"]?.status, "missing", JSON.stringify(r["recordings.whisper-cli"]))
    assert.equal(r["recordings.gpu-weights"]?.status, "missing", JSON.stringify(r["recordings.gpu-weights"]))
    assert.match(r["recordings.whisper-cli"].detail, /not on PATH/)
    assert.match(r["recordings.whisper-cli"].fix, /brew install whisper-cpp/)
    assert.match(r["recordings.gpu-weights"].detail, /^not downloaded/)
    assert.match(
      r["recordings.gpu-weights"].fix,
      /^brew install whisper-cpp, then dt setup recordings --item transcription-gpu-weights --allow download$/
    )
  })

  test("cr-dt-011 p-optional-absent-missing: with whisper-cli and no weights, whisper-cli reads ready and the weights missing, offered", () => {
    const ctx = machine(["uv", "ffmpeg", "whisper-cli"])
    const r = rows(ctx)
    assert.equal(r["recordings.whisper-cli"].status, "ready")
    assert.equal(r["recordings.gpu-weights"].status, "missing")
    const gpu = (plan(ctx, {}, SILICON) as any).actions.find((a: any) => a.id === "download-gpu-weights")
    assert.equal(gpu.state, "ready", "the weights not there are offered for download")
  })
})

// Skipped, and says so, on any other host: the items' os and arch come from the host, as in the other cr-dt-011
// pipeline tests that skip off a Mac. CI's shards run on Linux; the unit part above runs everywhere.
describe(
  "cr-dt-011 p-optional-absent-missing: through the engine, on a darwin/arm64 host",
  {
    skip:
      !HOST_IS_SILICON &&
      `the items read the host's os and arch: needs darwin/arm64, this is ${process.platform}/${process.arch}`,
  },
  () => {
    const p = HOST_IS_SILICON
      ? pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin` })
      : null
    const need = () => {
      if (!p) assert.fail(`needs darwin/arm64; this host is ${process.platform}/${process.arch}`)
      return p
    }

    test("cr-dt-011 p-optional-absent-missing: dt list env reads whisper-cli and transcription-gpu-weights missing", () => {
      const all = items(need())
      for (const id of ["whisper-cli", "transcription-gpu-weights"]) {
        const it = all.get(id)
        assert.ok(it, `env/${id} is listed`)
        assert.equal(it.needed, "optional", id)
        assert.equal(it.state, "missing", `env/${id}: ${it.state} — ${it.detail}`)
      }
    })

    test("cr-dt-011 p-optional-absent-missing: the recordings status line does not count them", () => {
      const r = dt(need(), ["status"])
      assert.equal(r.status, 0, r.stderr)
      const line = r.stdout.split("\n").find(l => /^\s+recordings\s/.test(l))
      assert.ok(line, r.stdout)
      assert.match(line, /CPU model missing/, "a required row still counts")
      assert.doesNotMatch(line, /whisper-cli|GPU/i, line)
    })

    test("cr-dt-011 p-optional-absent-missing: dt doctor shows each once, with no tick", () => {
      const { rows: shown, out, status } = doctorRows(need())
      assert.equal(status, 0, out)
      for (const title of ["whisper-cli", "GPU model"]) {
        const mine = shown.filter(r => r.unit === "recordings" && r.title === title)
        assert.equal(mine.length, 1, `${title} on ${mine.length} rows:\n${out}`)
        assert.notEqual(mine[0].mark, "✔", `${title} is ticked:\n${out}`)
        assert.doesNotMatch(mine[0].detail, /optional: without it/, "the configured workaround's wording is gone")
      }
    })
  }
)
