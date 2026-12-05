// cr-dt-011-a10-optional-default (the CLI part): on a fresh clone with no .env, TRANSCRIPTION_LANGUAGE does not
// count as missing in its unit's status line, and `dt doctor` shows it with its default, auto.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, doctorRows, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

describe("cr-dt-011 a10: an optional setting with a default is never missing", () => {
  const p = pipeline(["recordings"], {
    path: `${standIns(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin`,
    withEnvFile: false,
  })

  test("a fresh clone: no .env, and no TRANSCRIPTION_LANGUAGE anywhere the engine reads", () => {
    assert.ok(!fs.existsSync(path.join(p.root, ".env")))
    assert.equal(p.env.TRANSCRIPTION_LANGUAGE, undefined)
  })

  test("the status line of recordings does not count it", () => {
    const r = dt(p, ["status"])
    assert.equal(r.status, 0, r.stderr)
    const line = r.stdout.split("\n").find(l => /^\s+recordings\s/.test(l))
    assert.ok(line, r.stdout)
    assert.match(line, /^\s+recordings\s+configured\s/, "the line still has other work to show")
    assert.doesNotMatch(line, /[Tt]ranscription language|TRANSCRIPTION_LANGUAGE/)
  })

  test("its item reads ready, unset, falling back to auto", () => {
    const r = dt(p, ["get", "env-setup-items/recordings/transcription-language", "--json"])
    assert.equal(r.status, 0, r.stderr)
    const item = JSON.parse(r.stdout)
    assert.equal(item.needed, "optional")
    assert.equal(item.default, "auto")
    assert.equal(item.state, "ready")
    assert.equal(item.detail, "unset; falls back to auto")
  })

  test("dt doctor shows it once, ok, with its default auto", () => {
    const { rows, out } = doctorRows(p)
    const language = rows.filter(r => r.unit === "recordings" && r.title === "Transcription language")
    assert.equal(language.length, 1, out)
    assert.equal(language[0].mark, "✔")
    assert.match(language[0].detail, /falls back to auto/)
  })
})
