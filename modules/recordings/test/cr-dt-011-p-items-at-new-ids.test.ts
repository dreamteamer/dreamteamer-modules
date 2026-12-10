// cr-dt-011-p-items-at-new-ids: the items of recordings and connectors-macos live in the `env` collection's source
// folder, `env-items/<id>.item.yaml`, at their ESI D17 ids: a key item is named exactly its key and carries no `env`
// field, anything else a short lowercase slug, and the four generic ids are renamed so another module reuses one
// only to mean the same thing. Every id written as a string moves with them: a fix's `--item`, the setup verbs and
// the keys of the built pins.json.
//
// An old id is matched only as a whole id token (not after a letter, digit, `.`, `-` or `_`, not before a letter,
// digit, `-` or `_`): a unit's own check and action names (`recordings.gpu-weights`, `download-gpu-weights`) are
// not item ids, and new ids that contain an old one (`transcription-gpu-weights`) pass. Held-out tests are the test
// author's and are not scanned.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"
import { inspect as recordingsInspect } from "../lib/recordingsSetup.ts"

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const SELF = fileURLToPath(import.meta.url)
const MODULES = ["recordings", "connectors-macos"] as const
const mod = (m: string) => path.join(REPO, "modules", m)

/** The old id → the id it became (ESI D17's phase-3 renames, and the env revision's review item 2). */
const RENAMED: Record<string, string> = {
  "transcription-home": "TRANSCRIPTION_HOME",
  "files-folder": "FILES_FOLDER",
  "inbox-folders": "INBOX_FOLDERS",
  "transcription-language": "TRANSCRIPTION_LANGUAGE",
  "voice-memos-folder": "VOICE_MEMOS_FOLDER",
  "voice-memos-helper-dir": "VOICE_MEMOS_HELPER_DIR",
  "voice-memos-inbox": "VOICE_MEMOS_INBOX",
  "voice-memos-state": "VOICE_MEMOS_STATE",
  "voice-memos-store": "VOICE_MEMOS_STORE",
  "voice-memos-via-helper": "VOICE_MEMOS_VIA_HELPER",
  "python-env": "transcription-python-env",
  "gpu-weights": "transcription-gpu-weights",
  "helper-build": "voice-memos-helper",
  "helper-disk-access": "voice-memos-helper-disk-access",
}
const KEPT: Record<(typeof MODULES)[number], string[]> = {
  recordings: [
    "diarization-embedding",
    "diarization-segmentation",
    "ffmpeg",
    "ffprobe",
    "uv",
    "whisper-cli",
    "whisper-model",
  ],
  // 0.4.0 (cr-modules-020) retired codesign, sqlite3 and swiftc: its helper ships built
  "connectors-macos": ["launchctl"],
}
const EXPECTED: Record<(typeof MODULES)[number], string[]> = {
  recordings: [
    "FILES_FOLDER",
    "INBOX_FOLDERS",
    "TRANSCRIPTION_HOME",
    "TRANSCRIPTION_LANGUAGE",
    "transcription-python-env",
    "transcription-gpu-weights",
    ...KEPT.recordings,
  ].sort(),
  "connectors-macos": [
    "VOICE_MEMOS_FOLDER",
    "VOICE_MEMOS_HELPER_DIR",
    "VOICE_MEMOS_INBOX",
    "VOICE_MEMOS_PERSONAL_MARKER",
    "VOICE_MEMOS_STATE",
    "voice-memos-helper",
    "voice-memos-helper-disk-access",
    ...KEPT["connectors-macos"],
  ].sort(),
}
const KEY = /^[A-Z][A-Z0-9_]*$/
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

const itemsOf = (m: string) => {
  const dir = path.join(mod(m), "env-items")
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .sort()
    .map(f => ({
      file: f,
      id: f.replace(/\.item\.yaml$/, ""),
      doc: yaml.load(fs.readFileSync(path.join(dir, f), "utf8")) as any,
    }))
}
const allIds = () => new Set(MODULES.flatMap(m => itemsOf(m).map(i => i.id)))

/** Every text file this rule covers: both modules, the build scripts and the repo's tests, held-out tests aside. */
function scanned(): string[] {
  const out: string[] = []
  const skip = new Set(["node_modules", "dist", ".venv", "__pycache__", "heldout"])
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name)) continue
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (
        /\.(ts|mts|js|mjs|py|md|ya?ml|json|sh|swift|toml)$/.test(e.name) &&
        !/held-?out/i.test(e.name) &&
        p !== SELF
      )
        out.push(p)
    }
  }
  for (const m of MODULES) walk(mod(m))
  walk(path.join(REPO, "scripts"))
  walk(path.join(REPO, "tests"))
  return out
}
const token = (id: string) => new RegExp(`(?<![A-Za-z0-9._-])${id.replace(/[-]/g, "\\-")}(?![A-Za-z0-9_-])`)
/** Lines a rule may keep: a CHANGELOG's history. */
const lines = (f: string) => (/CHANGELOG/i.test(path.basename(f)) ? [] : fs.readFileSync(f, "utf8").split("\n"))

// 25 ids at cr-dt-011; 21 since connectors-macos 0.4.0 (cr-modules-020): VOICE_MEMOS_STORE, VOICE_MEMOS_VIA_HELPER,
// codesign, sqlite3 and swiftc retired, VOICE_MEMOS_PERSONAL_MARKER added. The renames stay listed: an old id is
// still never written.
test("cr-dt-011 p-items-at-new-ids: every item sits at env-items/<id>.item.yaml, the exact 21 ids", () => {
  for (const m of MODULES) {
    const items = itemsOf(m)
    assert.ok(
      items.every(i => i.file.endsWith(".item.yaml")),
      `${m}: a file in env-items is not <id>.item.yaml`
    )
    assert.deepEqual(items.map(i => i.id).sort(), EXPECTED[m], `${m}'s item ids`)
  }
  const all = MODULES.flatMap(m => itemsOf(m).map(i => i.id))
  assert.equal(all.length, 21)
  assert.equal(new Set(all).size, 21, "an id is shipped by both modules")
  assert.equal(Object.keys(RENAMED).length, 14, "14 renamed")
  assert.equal(Object.values(KEPT).flat().length, 8, "8 kept")
})

test("cr-dt-011 p-items-at-new-ids: a key item is named its key and carries no env field; any other a lowercase slug", () => {
  for (const m of MODULES)
    for (const { id, doc } of itemsOf(m)) {
      assert.equal(doc.env, undefined, `${m}: env/${id} still states env (compile writes it from the id)`)
      const keyed = doc.kind === "env-var" || (doc.kind === "path" && doc.input)
      assert.match(id, keyed ? KEY : SLUG, `${m}: env/${id} (${doc.kind})`)
      for (const dep of doc.depends_on ?? []) {
        assert.match(String(dep), /^env\/[^/]+$/, `${m}: env/${id} depends on ${dep}, not env/<id>`)
        assert.ok(allIds().has(String(dep).slice(4)), `${m}: env/${id} depends on ${dep}, which no item is`)
      }
    }
})

test("cr-dt-011 p-items-at-new-ids: no env-setup-items folder is left, and each package's files lists env-items", () => {
  for (const m of MODULES) {
    assert.ok(!fs.existsSync(path.join(mod(m), "env-setup-items")), `${m} still has env-setup-items/`)
    const pkg = JSON.parse(fs.readFileSync(path.join(mod(m), "package.json"), "utf8"))
    assert.ok(pkg.files.includes("env-items"), `${m}'s files does not list env-items`)
    assert.ok(!pkg.files.includes("env-setup-items"), `${m}'s files still lists env-setup-items`)
  }
})

test("cr-dt-011 p-items-at-new-ids: no old kind and no old id is left as a whole id token", () => {
  const hits: string[] = []
  for (const f of scanned())
    lines(f).forEach((l, n) => {
      const where = `${path.relative(REPO, f)}:${n + 1}`
      if (/env-setup-item/i.test(l)) hits.push(`${where}: the old kind — ${l.trim()}`)
      for (const old of Object.keys(RENAMED)) if (token(old).test(l)) hits.push(`${where}: ${old} — ${l.trim()}`)
    })
  assert.deepEqual(hits, [])
  // the rule's own edges: a unit's check and action names, and the new ids that contain an old one
  for (const kept of [
    "recordings.gpu-weights",
    "download-gpu-weights",
    "transcription-gpu-weights",
    "voice-memos-helper-disk-access",
    "transcription-python-env",
  ])
    assert.ok(!Object.keys(RENAMED).some(old => token(old).test(kept)), `${kept} reads as an old id`)
  assert.ok(token("gpu-weights").test("--item gpu-weights --allow download"))
  assert.ok(token("python-env").test("env/python-env"))
})

test("cr-dt-011 p-items-at-new-ids: every --item a fix prints names an item that exists", () => {
  const ids = allIds()
  const named = new Set<string>()
  // as written in the two units, their tools and their documents
  for (const m of MODULES)
    for (const f of scanned().filter(f => f.startsWith(mod(m) + path.sep) && !f.includes(`${path.sep}test${path.sep}`)))
      for (const hit of fs.readFileSync(f, "utf8").matchAll(/--item\s+([A-Za-z0-9_-]+)/g)) named.add(hit[1])
  // and as recordings' unit prints them on a bare Apple Silicon machine, where every row has its fix
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-ids-root-")))
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-ids-home-")))
  after(() => [root, home].forEach(d => fs.rmSync(d, { recursive: true, force: true })))
  const ctx = { root, env: { PATH: "", TRANSCRIPTION_HOME: home }, receiptDir: path.join(root, "receipts") }
  const fixes = recordingsInspect(ctx, { platform: "darwin", arch: "arm64" }).checks.flatMap(c =>
    c.fix ? [c.fix] : []
  )
  const printed = fixes.flatMap(f => [...f.matchAll(/--item\s+([A-Za-z0-9_-]+)/g)].map(h => h[1]))
  assert.ok(
    printed.includes("transcription-gpu-weights") && printed.includes("transcription-python-env"),
    fixes.join("\n")
  )
  for (const p of printed) named.add(p)
  // connectors-macos 0.4.0's fixes are its own commands (npx dt-voice-memos setup), none an --item
  assert.ok(named.size >= 6, `only ${[...named].join(", ")}`)
  for (const n of named) assert.ok(ids.has(n), `--item ${n} names no item`)
})

test("cr-dt-011 p-items-at-new-ids: every key of the built pins.json is an item id", () => {
  const pins = JSON.parse(
    fs.readFileSync(path.join(mod("recordings"), "dist", "skills", "transcribing-recordings", "pins.json"), "utf8")
  )
  const ids = allIds()
  assert.deepEqual(Object.keys(pins).sort(), [
    "diarization-embedding",
    "diarization-segmentation",
    "transcription-gpu-weights",
    "whisper-model",
  ])
  for (const k of Object.keys(pins)) assert.ok(ids.has(k), `pins.json key ${k} is no item id`)
})
