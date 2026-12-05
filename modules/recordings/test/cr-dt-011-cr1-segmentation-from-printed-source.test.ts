// cr-dt-011 code review round 1, finding segmentation-fetched-through-the-rate-limited-api: the segmentation
// archive is fetched from the very URL its item prints as `source` at the consent prompt and in `dt get`, never
// from GitHub's API (sixty calls an hour with no account), and its byte count is checked before anything moves.
//
// Network-free: the real item's URL is caught by a stand-in for the fetch, which records the URL and stops before
// a byte is asked for; the bytes come from a local fixture server on 127.0.0.1 serving a tiny synthetic archive.
// ⚠ A missing python3 FAILS here rather than skipping.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"

const MOD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SKILL = path.join(MOD, "skills", "transcribing-recordings")
const CASES = path.join(MOD, "test", "transcribing-recordings")
const PY = process.env.PYTHON || "python3"
const item = yaml.load(
  fs.readFileSync(path.join(MOD, "env-setup-items", "diarization-segmentation.env-setup-item.yaml"), "utf8")
) as any

/** The URL fetch_segmentation asks for, given the item's own download block, with the fetch stood in for. */
function fetchedUrl(): string {
  const script = `
import json, sys, tempfile, os
sys.path.insert(0, sys.argv[1])
import downloads as D
class Caught(Exception):
    pass
seen = []
def stand_in(url, dst, headers=None):
    seen.append(url)
    raise Caught()
D._fetch = stand_in
try:
    D.fetch_segmentation(json.loads(sys.argv[2]), os.path.join(tempfile.mkdtemp(prefix="dtm-cr1-"), "seg.onnx"))
except Caught:
    pass
print(json.dumps(seen))
`
  const r = spawnSync(PY, ["-B", "-I", "-c", script, SKILL, JSON.stringify(item.download)], { encoding: "utf8" })
  assert.ok(!r.error, `${PY} did not start (${(r.error as any)?.code})`)
  assert.equal(r.status, 0, r.stderr)
  const seen = JSON.parse(r.stdout.trim()) as string[]
  assert.equal(seen.length, 1, `expected one fetch, got ${JSON.stringify(seen)}`)
  return seen[0]
}

test("cr-dt-011 cr1 segmentation-url: the archive is fetched from the source the consent prompt prints", () => {
  assert.match(item.download.source, /^github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/.+$/)
  const url = fetchedUrl()
  assert.equal(url, `https://${item.download.source}`, "the fetch URL is the printed source, byte for byte")
  assert.doesNotMatch(url, /api\.github\.com|\/releases\/assets\//, "never GitHub's rate-limited API")
})

test("cr-dt-011 cr1 segmentation-url: the item says what pins the archive, and no API route is left", () => {
  // the source publishes no checksum for this archive, and its release download URL cannot prove an asset id:
  // the byte count is what the fetch checks, and the item says so rather than naming an id nobody verifies
  assert.ok(Number.isInteger(item.download.size) && item.download.size > 0)
  if (!item.download.checksum)
    assert.doesNotMatch(String(item.download.revision), /release asset \d+/, "an asset id the fetch never checks")
  const src = fs.readFileSync(path.join(SKILL, "downloads.py"), "utf8")
  assert.doesNotMatch(src, /api\.github\.com|releases\/assets/, "downloads.py keeps no API route")
})

test("cr-dt-011 cr1 segmentation-url: the fixture's archive lands from the source path, and a wrong size leaves nothing", () => {
  const r = spawnSync(PY, ["-B", "-m", "unittest", "-v", "test_downloads.SegmentationArchive"], {
    cwd: CASES,
    encoding: "utf8",
  })
  assert.ok(!r.error, `${PY} did not start`)
  assert.equal(r.status, 0, r.stderr)
  for (const name of [
    "test_the_archive_is_fetched_from_its_source",
    "test_an_archive_the_source_does_not_serve_is_refused",
    "test_an_archive_of_another_size_is_refused_and_leaves_nothing",
  ])
    assert.match(r.stderr, new RegExp(`${name} \\([^)]*\\)[^\\n]*(\\n[^\\n]*)*?ok`), `${name} did not pass`)
})
