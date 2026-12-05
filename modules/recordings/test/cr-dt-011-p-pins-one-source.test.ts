// cr-dt-011-p-pins-one-source: the item is the one source of a download's facts (ESI D11). The build writes
// dist/skills/transcribing-recordings/pins.json from the items' download blocks; the skill's Python and the
// setup unit read that file and hold no revision, checksum or source of their own.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"
import { packedFiles } from "../../../tests/helpers/workspace.ts"

const MOD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const ITEMS = path.join(MOD, "env-setup-items")
const SKILL = path.join(MOD, "skills", "transcribing-recordings")

const downloadItems = () =>
  fs
    .readdirSync(ITEMS)
    .filter(f => f.endsWith(".env-setup-item.yaml"))
    .map(f => ({
      name: f.replace(/\.env-setup-item\.yaml$/, ""),
      doc: yaml.load(fs.readFileSync(path.join(ITEMS, f), "utf8")) as any,
    }))
    .filter(i => i.doc.download && (i.doc.needed_by ?? []).includes("skills/transcribing-recordings"))

test("cr-dt-011 p-pins-one-source: the built pins.json equals the items' download blocks", () => {
  const items = downloadItems()
  assert.deepEqual(
    items.map(i => i.name).sort(),
    ["diarization-embedding", "diarization-segmentation", "gpu-weights", "whisper-model"],
    "the four downloads the transcription skill makes"
  )
  const pins = JSON.parse(
    fs.readFileSync(path.join(MOD, "dist", "skills", "transcribing-recordings", "pins.json"), "utf8")
  )
  assert.deepEqual(pins, Object.fromEntries(items.map(i => [i.name, i.doc.download])))
  for (const i of items) {
    const d = i.doc.download
    assert.ok(
      d.source && d.licence && Number.isInteger(d.size) && d.size > 0,
      `${i.name}: source, licence, size in bytes`
    )
    assert.ok(d.revision || d.checksum, `${i.name}: a revision or a checksum`)
    if (d.checksum) assert.match(d.checksum, /^sha256:[0-9a-f]{64}$/, i.name)
    if (String(d.source).startsWith("huggingface.co/"))
      assert.match(d.revision, /^[0-9a-f]{40}$/, `${i.name}: a full commit`)
  }
})

test("cr-dt-011 p-pins-one-source: the package ships the items and the built pins", () => {
  const files = packedFiles("recordings")
  assert.ok(files.includes("dist/skills/transcribing-recordings/pins.json"), "pins.json is not in the tarball")
  for (const i of downloadItems())
    assert.ok(files.includes(`env-setup-items/${i.name}.env-setup-item.yaml`), `${i.name} is not in the tarball`)
})

test("cr-dt-011 p-pins-one-source: no script holds a revision, checksum or source of its own", () => {
  const scripts = fs.readdirSync(SKILL).filter(f => f.endsWith(".py"))
  assert.ok(
    scripts.includes("engines.py") && scripts.includes("transcribe_meeting.py") && scripts.includes("downloads.py")
  )
  const literals = downloadItems().flatMap(i =>
    [i.doc.download.source, i.doc.download.revision, i.doc.download.checksum].filter(Boolean)
  )
  for (const f of [...scripts.map(s => path.join(SKILL, s)), path.join(MOD, "lib", "recordingsSetup.ts")]) {
    const text = fs.readFileSync(f, "utf8")
    assert.doesNotMatch(text, /\b[0-9a-f]{40}\b/, `${path.basename(f)} holds a commit literal`)
    assert.doesNotMatch(text, /\b[0-9a-f]{64}\b/, `${path.basename(f)} holds a sha256 literal`)
    assert.doesNotMatch(text, /GGML_(REVISION|SHA256|SIZE|REPO)\b/, `${path.basename(f)} keeps a pin constant`)
    for (const l of literals) {
      const bare = String(l).replace(/^(sha256:|release asset )/, "")
      assert.ok(!text.includes(bare), `${path.basename(f)} repeats ${bare}`)
    }
    assert.doesNotMatch(text, /ivrit-ai\/whisper|k2-fsa\/sherpa-onnx\/releases/, `${path.basename(f)} names a source`)
  }
})
