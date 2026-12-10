// cr-dt-012 p-transcriber-passes-language: TRANSCRIPTION_LANGUAGE=he held only in the user file, then only in this
// workspace's .env, reaches the transcriber's Python run: the environment the transcriber hands a stand-in uv holds
// `he` both times (locations.py reads the language from that environment). Every key the transcriber's items declare
// is passed from the first layer that holds it; nothing past uv runs.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { tempHome } from "../../../tests/helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv, standIn } from "../../../tests/helpers/layered.ts"

after(cleanup)

const root = layeredWorkspace(["recordings"])
const bin = tempHome("uv-bin-")
const seen = path.join(bin, "env.txt")
standIn(bin, "uv", `#!/bin/sh\nenv > "${seen}"\nexit 0\n`)

/** The environment the transcriber handed uv for `sync`, as KEY → value. */
function uvEnv(home: string): Record<string, string> {
  fs.rmSync(seen, { force: true })
  const r = spawnSync(
    process.execPath,
    [path.join(root, "node_modules", "@dreamteamer", "recordings", "dist", "bin", "transcribe.js"), "sync"],
    {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home, { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` }),
    }
  )
  assert.equal(r.status, 0, r.stderr + r.stdout)
  return Object.fromEntries(
    fs
      .readFileSync(seen, "utf8")
      .split("\n")
      .filter(l => l.includes("="))
      .map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
  )
}

test("TRANSCRIPTION_LANGUAGE held only in the user file reaches uv", () => {
  fs.writeFileSync(path.join(root, ".env"), "")
  const env = uvEnv(userHome(["TRANSCRIPTION_LANGUAGE=he", "HF_HUB_OFFLINE=1"]))
  assert.equal(env.TRANSCRIPTION_LANGUAGE, "he")
  assert.equal(env.HF_HUB_OFFLINE, "1")
})

test("TRANSCRIPTION_LANGUAGE held only in this workspace's .env reaches uv", () => {
  fs.writeFileSync(path.join(root, ".env"), "TRANSCRIPTION_LANGUAGE=he\n")
  const env = uvEnv(userHome(null))
  assert.equal(env.TRANSCRIPTION_LANGUAGE, "he")
})

test("an empty export does not hide the layered value, and no layer leaves the key out", () => {
  fs.writeFileSync(path.join(root, ".env"), "")
  const home = userHome(["TRANSCRIPTION_LANGUAGE=he"])
  fs.rmSync(seen, { force: true })
  const r = spawnSync(
    process.execPath,
    [path.join(root, "node_modules", "@dreamteamer", "recordings", "dist", "bin", "transcribe.js"), "sync"],
    {
      cwd: root,
      encoding: "utf8",
      env: spawnEnv(home, {
        PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
        TRANSCRIPTION_LANGUAGE: "",
      }),
    }
  )
  assert.equal(r.status, 0, r.stderr)
  assert.match(fs.readFileSync(seen, "utf8"), /^TRANSCRIPTION_LANGUAGE=he$/m)
  const none = uvEnv(userHome(null))
  assert.equal(none.TRANSCRIPTION_LANGUAGE, undefined)
})

// Task 8 (ENV D30): the transcriber's keys are its env records — every `env-items/<id>.item.yaml` of recordings
// that is an env-var or a path needed by the transcribing skill, the record's id being its key (ESI D17) — plus
// HF_HUB_OFFLINE, which no record declares. Each one held only in the user file reaches uv.
test("every key record of the transcriber, read from env-items/<KEY>.item.yaml, reaches uv from the user file", () => {
  const items = path.join(root, "node_modules", "@dreamteamer", "recordings", "env-items")
  const keys = fs
    .readdirSync(items)
    .filter(f => f.endsWith(".item.yaml"))
    .map(f => ({ id: f.slice(0, -".item.yaml".length), text: fs.readFileSync(path.join(items, f), "utf8") }))
    .filter(
      ({ id, text }) =>
        /^[A-Z][A-Z0-9_]*$/.test(id) &&
        /^kind: (env-var|path)$/m.test(text) &&
        /^needed_by: \[.*skills\/transcribing-recordings.*\]$/m.test(text)
    )
    .map(({ id }) => id)
    .sort()
  assert.deepEqual(keys, ["TRANSCRIPTION_HOME", "TRANSCRIPTION_LANGUAGE"])
  fs.writeFileSync(path.join(root, ".env"), "")
  const held: Record<string, string> = {
    TRANSCRIPTION_HOME: path.join(tempHome("th-"), "transcription home"),
    TRANSCRIPTION_LANGUAGE: "he",
    HF_HUB_OFFLINE: "1",
  }
  const env = uvEnv(userHome(Object.entries(held).map(([k, v]) => `${k}=${v}`)))
  for (const key of [...keys, "HF_HUB_OFFLINE"]) assert.equal(env[key], held[key], `${key} from the user file`)
})
