// cr-dt-011-a1-download-facts-at-consent: at the consent prompt and in --json, each of the four model downloads
// prints its source, size, revision or checksum, and licence; and each size is within 10% of what the source
// serves at that pin (the segmentation file: the archive), read from the source's own metadata, over the network
// and with no account.
//
// The prompt is answered `n` every time (test/pipeline.ts drives it on a pseudo-terminal), so no action runs;
// and `uv` on PATH is a stand-in that does nothing, so even an action that did run could fetch nothing. The
// metadata reads are the only network calls: Hugging Face's tree listing at the revision, and a HEAD on each
// GitHub release asset's own URL. No model or weight byte is requested.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, onTerminal, dt, items, appleSilicon, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** Each download by the id of its env item; the unit's action is `download-<name>` (the GPU pass's keeps its own name). */
const DOWNLOADS = ["whisper-model", "diarization-segmentation", "diarization-embedding", "transcription-gpu-weights"]
const GPU_ITEM = "transcription-gpu-weights"
const ACTION = (item: string) => (item === GPU_ITEM ? "download-gpu-weights" : `download-${item}`)
/** The downloads this machine plans: the GPU pass's weights only where the GPU pass runs. */
const PLANNED = DOWNLOADS.filter(d => d !== GPU_ITEM || appleSilicon)

/** GET a metadata URL as JSON, no credentials, with a timer. */
async function meta(url: string): Promise<any> {
  const r = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "dreamteamer-modules-test" },
    signal: AbortSignal.timeout(30_000),
    redirect: "follow",
  })
  assert.equal(r.status, 200, `${url} answered ${r.status}`)
  return r.json()
}

/** What the source serves at the item's pin, in bytes, read from metadata alone. */
async function servedSize(d: Record<string, any>): Promise<number> {
  const hf = /^huggingface\.co\/([^/]+\/[^/]+)$/.exec(d.source)
  if (hf) {
    // the tree at the revision lists each file's size (an LFS file's own size): no file is opened
    const tree: { path: string; size: number; lfs?: { size: number } }[] = await meta(
      `https://huggingface.co/api/models/${hf[1]}/tree/${d.revision}`
    )
    const sizes = new Map(tree.map(f => [f.path, f.lfs?.size ?? f.size]))
    for (const f of d.files) assert.ok(sizes.has(f), `${d.source} at ${d.revision} has no ${f}`)
    return d.files.reduce((sum: number, f: string) => sum + (sizes.get(f) ?? 0), 0)
  }
  // a release asset: a HEAD on the source's own download URL, the one downloads.py fetches (cr1), redirects
  // followed, reads the Content-Length of what it serves; no body is requested. (GitHub's API would give the same size, but allows a machine with no
  // account sixty calls an hour, which a shared network spends.)
  assert.match(d.source, /^github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/.+$/, `an unknown source: ${d.source}`)
  const r = await fetch(`https://${d.source}`, {
    method: "HEAD",
    headers: { "User-Agent": "dreamteamer-modules-test" },
    signal: AbortSignal.timeout(30_000),
    redirect: "follow",
  })
  assert.equal(r.status, 200, `HEAD ${d.source} answered ${r.status}`)
  return Number(r.headers.get("content-length"))
}

/** The four facts, each present: where from, how big, pinned how, under which licence. */
function fourFacts(d: Record<string, any> | undefined, what: string) {
  assert.ok(d, `${what}: no download block`)
  assert.match(String(d.source), /^(huggingface\.co|github\.com)\//, `${what}: source`)
  assert.ok(Number.isInteger(d.size) && d.size > 0, `${what}: size`)
  assert.ok(d.revision || d.checksum, `${what}: revision or checksum`)
  assert.ok(String(d.licence ?? "").length > 0, `${what}: licence`)
}

describe("cr-dt-011 a1: each model download's four facts, at consent and in --json, and true to the source", () => {
  // a venv stand-in at the default home, so the downloads are the next step and the prompt asks for each
  const p = pipeline(["recordings"], {
    path: `${standIns(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin`,
  })
  const transcription = path.join(p.home, ".cache", "dreamteamer", "transcription")
  fs.mkdirSync(path.join(transcription, "venv", "bin"), { recursive: true })
  fs.writeFileSync(path.join(transcription, "venv", "bin", "python"), "", { mode: 0o755 })
  const declared = items(p)

  test("at the consent prompt: each planned download prints its four facts above its effect, and is declined", () => {
    const r = onTerminal(p, ["setup", "recordings"])
    assert.equal(r.status, 0, r.out + r.stderr)
    for (const name of PLANNED) {
      const d = declared.get(name)?.download
      fourFacts(d, name)
      // `<title> — download\n    download from <source> · size <n> · licence <l> · revision <r> · checksum <c>`
      const block = r.out.split(/\n(?=\S)/).find(b => b.includes(`download from ${d.source} ·`))
      assert.ok(block, `no consent prompt names ${d.source}:\n${r.out}`)
      assert.match(block, / — download\b/, `${name}: asked for its download consent`)
      assert.ok(block.includes(`size ${d.size}`), `${name}: size`)
      assert.ok(block.includes(`licence ${d.licence}`), `${name}: licence`)
      if (d.revision) assert.ok(block.includes(`revision ${d.revision}`), `${name}: revision`)
      if (d.checksum) assert.ok(block.includes(`checksum ${d.checksum}`), `${name}: checksum`)
      assert.match(block, /run it\? \[y\/N\]/)
    }
    assert.equal((r.out.match(/download from /g) ?? []).length, PLANNED.length, "one prompt per planned download")
    assert.ok(!r.out.includes(p.home), "no path of the home is printed")
    assert.doesNotMatch(r.out, /✔ download-/, "every download was declined")
    assert.ok(!fs.existsSync(path.join(transcription, "models")), "nothing was fetched")
  })

  test("in --json: each planned download action carries the same four facts as its item", () => {
    const r = dt(p, ["setup", "recordings", "--no-input", "--json"])
    assert.equal(r.status, 0, r.stderr)
    const pending = JSON.parse(r.stdout).units.find((u: any) => u.id === "recordings").pending
    for (const name of PLANNED) {
      const action = pending.find((a: any) => a.id === ACTION(name))
      assert.ok(action, `${ACTION(name)} is not pending`)
      fourFacts(action.download, ACTION(name))
      assert.deepEqual(action.download, declared.get(name)?.download, `${name}: one source of truth`)
    }
  })

  test("each item's size is within 10% of what its source serves at the pin, read from metadata", async () => {
    for (const name of DOWNLOADS) {
      const d = declared.get(name)?.download
      fourFacts(d, name)
      const served = await servedSize(d)
      assert.ok(served > 0, `${name}: the source reports no size`)
      assert.ok(
        Math.abs(d.size - served) <= served * 0.1,
        `${name}: the item says ${d.size} bytes, the source serves ${served} at ${d.revision ?? d.checksum}`
      )
    }
  })
})
