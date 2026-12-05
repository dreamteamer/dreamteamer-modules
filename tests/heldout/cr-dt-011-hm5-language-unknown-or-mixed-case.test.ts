// HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h5-language-unknown-or-mixed-case).
//
// TRANSCRIPTION_LANGUAGE=fr, =HE and =En: the item's state (dt list, from .env) and the language a run with no
// --language resolves (the skill's own resolver, locations.run_language, in a bare python3, no model loaded)
// agree. fr never reads ready and is never passed to the engine silently; HE and En are accepted by both or
// refused by both. Written by the test stage from the record's steps and expected; the builder never read it.
//
// Nothing here runs `dt setup`, performs a grant, or fetches a model.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "../helpers/workspace.ts"
import { pipeline, dt, standIns, cleanupPipeline, type Pipeline } from "../../modules/recordings/test/pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** `dt list env --json`, read here and not through pipeline.ts, keyed by the record's bare id (`FILES_FOLDER`). */
function envItems(p: Pipeline): Map<string, Record<string, any>> {
  const r = dt(p, ["list", "env", "--json"])
  assert.equal(r.status, 0, r.stderr)
  return new Map(JSON.parse(r.stdout).map((i: Record<string, any>) => [String(i.id).replace(/^env\//, ""), i]))
}

const SKILL = path.join(import.meta.dirname, "..", "..", "modules", "recordings", "skills", "transcribing-recordings")

/** What a run with no --language does with this setting: the language it passes, or the refusal it prints. */
function resolve(value: string): { language: string | null; refused: string | null } {
  const r = spawnSync(
    "python3",
    [
      "-I",
      "-c",
      "import json, sys\nsys.path.insert(0, sys.argv[1])\nimport locations\ntry:\n    print(json.dumps({'language': locations.run_language(None, {'TRANSCRIPTION_LANGUAGE': sys.argv[2]})}))\nexcept SystemExit as e:\n    print(json.dumps({'refused': str(e)}))\n",
      SKILL,
      value,
    ],
    { encoding: "utf8", timeout: 30_000 }
  )
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  return { language: out.language ?? null, refused: out.refused ?? null }
}

test("cr-dt-011 hm5-language-unknown-or-mixed-case: the item and a run judge fr, HE and En alike", () => {
  const p = pipeline(["recordings"], { path: `${standIns(["uv", "ffmpeg", "ffprobe"])}:/usr/bin:/bin` })
  const envFile = path.join(p.root, ".env")
  const base = fs.readFileSync(envFile, "utf8")
  for (const value of ["fr", "HE", "En"]) {
    fs.writeFileSync(envFile, `${base}TRANSCRIPTION_LANGUAGE=${value}\n`)
    const it = envItems(p).get("TRANSCRIPTION_LANGUAGE")
    const run = resolve(value)
    const itemAccepts = it?.state === "ready"
    const runAccepts = run.refused === null
    if (value === "fr") {
      assert.notEqual(it?.state, "ready", `fr: the item reads ${it?.state}`)
      assert.notEqual(run.language, "fr", "fr is never passed to the engine silently")
    }
    assert.equal(
      itemAccepts,
      runAccepts,
      `${value}: the item reads ${it?.state} (${it?.detail}), the run ${JSON.stringify(run)}`
    )
    if (runAccepts && itemAccepts)
      assert.ok(["he", "en", null].includes(run.language), `${value}: the run resolves ${run.language}`)
  }
})
