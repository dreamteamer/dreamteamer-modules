// cr-dt-011 code review round 1, finding inside-home-already-in-env-fails-the-plan: a TRANSCRIPTION_HOME that
// .env already holds, resolving inside the workspace, reads through the engine as every recordings action
// blocked, naming the key and never its value, with nothing written. A home given now (a flag, or the shell's
// environment, which the engine would copy into .env) is still refused before any write.
//
// A throwaway workspace and HOME under the system temp folder; no --allow, no --authorize, nothing fetched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

const ACTIONS = ["provision-venv", "download-whisper-model", "download-diarization-segmentation"]

describe("cr-dt-011 cr1 inside-home: a home already in .env inside the workspace", () => {
  const p = pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin` })
  const envFile = path.join(p.root, ".env")
  const inside = path.join(p.root, "inside-home")
  const base = fs.readFileSync(envFile, "utf8")

  test("cr-dt-011 cr1 inside-home: dt setup recordings lists every action blocked, names the key, writes nothing", () => {
    fs.writeFileSync(envFile, `${base}TRANSCRIPTION_HOME=${inside}\n`)
    const before = fs.readFileSync(envFile, "utf8")
    const r = dt(p, ["setup", "recordings", "--no-input", "--json"])
    const out = r.stdout + r.stderr
    assert.ok(!out.includes(inside), `the value is printed:\n${out}`)
    const json = JSON.parse(r.stdout)
    const unit = (json.units ?? json).find?.((u: any) => u.id === "recordings" || u.unit === "recordings") ?? json
    assert.deepEqual(unit.failed ?? [], [], `the plan failed:\n${out}`)
    const pending = new Map((unit.pending ?? []).map((a: any) => [a.id, a]))
    for (const id of [...ACTIONS, "download-diarization-embedding", "verify-cpu"]) {
      const a: any = pending.get(id)
      assert.ok(a, `${id} is not listed:\n${out}`)
      assert.equal(a.state, "blocked", `${id}:\n${out}`)
      assert.match(JSON.stringify(a), /TRANSCRIPTION_HOME resolves inside the workspace/, id)
    }
    assert.equal(fs.readFileSync(envFile, "utf8"), before, ".env is unchanged")
    assert.ok(!fs.existsSync(inside), "nothing was made at the home")
  })

  test("cr-dt-011 cr1 inside-home: a home given as a flag, or only by the shell, is refused and never reaches .env", () => {
    fs.writeFileSync(envFile, base)
    const flagged = dt(p, ["setup", "recordings", "--no-input", "--input", `TRANSCRIPTION_HOME=${inside}`])
    assert.match(flagged.stdout + flagged.stderr, /TRANSCRIPTION_HOME resolves inside the workspace/)
    assert.ok(!(flagged.stdout + flagged.stderr).includes(inside), "the value is printed")
    assert.equal(fs.readFileSync(envFile, "utf8"), base, "a flagged inside home is not written")
    const shell = { ...p, env: { ...p.env, TRANSCRIPTION_HOME: inside } }
    const exported = dt(shell, ["setup", "recordings", "--no-input"])
    assert.match(exported.stdout + exported.stderr, /TRANSCRIPTION_HOME resolves inside the workspace/)
    assert.equal(fs.readFileSync(envFile, "utf8"), base, "the shell's inside home is not copied into .env")
  })
})
