// cr-dt-011-p-language-default: a transcription run that names no language uses TRANSCRIPTION_LANGUAGE (auto,
// he, en), and auto (detect) when it is unset. The resolution's cases live in
// transcribing-recordings/test_language.py (stdlib unittest); here the installed entry is driven in a throwaway
// workspace under the system temp folder, with the workspace .env as the only source of the setting. A stand-in
// `uv` runs the skill's real command line with run() replaced, so nothing is decoded, downloaded or recognized.
//
// ⚠ A missing python3 FAILS here rather than skipping: a skipped file is green everywhere and tested nowhere.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { virginWorkspace, packedInto, run, cleanup, closure } from "../../../tests/helpers/workspace.ts"

after(cleanup)
const made: string[] = []
after(() => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })))
const tmp = (p: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))
  made.push(d)
  return d
}
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "transcribing-recordings")
const PY = process.env.PYTHON || "python3"

test("cr-dt-011 p-language-default: the resolution's cases (test_language.py) all run and pass", () => {
  const r = spawnSync(PY, ["-B", "-m", "unittest", "-v", "test_language"], { cwd: HERE, encoding: "utf8" })
  assert.ok(!r.error, `${PY} did not start (${(r.error as any)?.code}) — the language cases need a python3 on PATH`)
  assert.equal(r.status, 0, r.stderr)
  const ran = /Ran (\d+) tests?/.exec(r.stderr)
  assert.ok(ran && Number(ran[1]) >= 9, `expected the whole language suite to run, got: ${ran?.[0] ?? r.stderr}`)
  assert.doesNotMatch(r.stderr, /skipped/i, "no case may skip")
})

describe("cr-dt-011 p-language-default, through the installed entry in a throwaway workspace", () => {
  const python = spawnSync("sh", ["-c", `command -v ${PY}`], { encoding: "utf8" }).stdout.trim()
  const root = virginWorkspace()
  const from = packedInto(tmp("dtm-from-"), ...closure("recordings"))
  const env = { PATH: "", HOME: tmp("dtm-HOME-") }
  const bins = tmp("dtm-bin-")
  // `uv run python transcribe_meeting.py run <record> <audio> …` → the skill's own main() with run() replaced
  const shim =
    "import sys, transcribe_meeting as tm; " +
    "tm.run = lambda *a, **k: print('LANGUAGE=' + str(k['language'])); tm.main(sys.argv[1:])"
  fs.writeFileSync(
    path.join(bins, "uv"),
    `#!/bin/sh\n[ "$1" = run ] && [ "$4" = run ] || exit 9\nshift 3\nexec "${python}" -B -c "${shim}" "$@"\n`,
    { mode: 0o755 }
  )
  env.PATH = `${bins}:/usr/bin:/bin`
  const entry = () => path.join(root, "node_modules", "@dreamteamer", "recordings", "dist", "bin", "transcribe.js")
  const setting = (value: string | null) => {
    const file = path.join(root, ".env")
    const kept = (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
      .split("\n")
      .filter(l => l && !l.startsWith("TRANSCRIPTION_LANGUAGE="))
    fs.writeFileSync(file, [...kept, ...(value === null ? [] : [`TRANSCRIPTION_LANGUAGE=${value}`])].join("\n") + "\n")
  }
  const transcribe = (...extra: string[]) =>
    spawnSync(process.execPath, [entry(), "run", "rec.recording.md", "audio.m4a", ...extra], {
      cwd: root,
      env,
      encoding: "utf8",
    })

  test("installed (no setup run), the entry is there", () => {
    assert.ok(python, `${PY} is not on PATH`)
    const r = run(root, ["install", "@dreamteamer/recordings", "--from", from, "--no-input"], env)
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.ok(fs.existsSync(entry()), entry())
  })

  test("unset: the run detects (auto)", () => {
    setting(null)
    const r = transcribe()
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^LANGUAGE=None$/m)
  })

  test("TRANSCRIPTION_LANGUAGE=he in .env: a run that names no language is told he; auto detects", () => {
    setting("he")
    assert.match(transcribe().stdout, /^LANGUAGE=he$/m)
    setting("auto")
    assert.match(transcribe().stdout, /^LANGUAGE=None$/m)
    setting("en")
    assert.match(transcribe().stdout, /^LANGUAGE=en$/m)
  })

  test("a run that names its language wins over the setting", () => {
    setting("he")
    assert.match(transcribe("--language", "en").stdout, /^LANGUAGE=en$/m)
  })

  test("a setting outside auto, he, en stops the run, and the refusal does not repeat it", () => {
    setting("xq-synthetic")
    const r = transcribe()
    assert.notEqual(r.status, 0)
    assert.doesNotMatch(r.stdout, /LANGUAGE=/, "the run never started")
    assert.match(r.stderr, /TRANSCRIPTION_LANGUAGE is not one of auto, he, en/)
    assert.doesNotMatch(r.stderr + r.stdout, /xq-synthetic/)
  })
})
