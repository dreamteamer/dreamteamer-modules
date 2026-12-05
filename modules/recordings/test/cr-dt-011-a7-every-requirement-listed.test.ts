// cr-dt-011-a7-every-requirement-listed: `dt list env-setup-items` lists one item, with a state, for each
// requirement phase 3 of the design names, for recordings and for connectors-macos: the listed set is the
// expected set, no more and no less.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, items, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** Each module's items, with the key an env-var or path item declares (phase 3's named keys among them). */
const EXPECTED: Record<string, Record<string, string | null>> = {
  recordings: {
    "transcription-home": "TRANSCRIPTION_HOME",
    "files-folder": "FILES_FOLDER",
    "inbox-folders": "INBOX_FOLDERS",
    "transcription-language": "TRANSCRIPTION_LANGUAGE",
    ffmpeg: null,
    ffprobe: null,
    uv: null,
    "python-env": null,
    "whisper-model": null,
    "diarization-segmentation": null,
    "diarization-embedding": null,
    "whisper-cli": null,
    "gpu-weights": null,
  },
  "connectors-macos": {
    sqlite3: null,
    launchctl: null,
    codesign: null,
    swiftc: null,
    "helper-build": null,
    "helper-disk-access": null,
    "voice-memos-folder": "VOICE_MEMOS_FOLDER",
    "voice-memos-inbox": "VOICE_MEMOS_INBOX",
    "voice-memos-store": "VOICE_MEMOS_STORE",
    "voice-memos-state": "VOICE_MEMOS_STATE",
    "voice-memos-helper-dir": "VOICE_MEMOS_HELPER_DIR",
    "voice-memos-via-helper": "VOICE_MEMOS_VIA_HELPER",
  },
}
const STATES = ["ready", "configured", "missing", "unverified", "blocked", "not-needed-here", "not needed here"]

describe("cr-dt-011 a7: every requirement is listed", () => {
  const p = pipeline(["recordings", "connectors-macos"], { path: `${standIns(["uv", "ffmpeg"])}:/usr/bin:/bin` })

  test("dt list env-setup-items: the listed ids are the expected set, each with a state", () => {
    const listed = items(p)
    const expected = Object.entries(EXPECTED).flatMap(([m, names]) => Object.keys(names).map(n => `${m}/${n}`))
    assert.deepEqual([...listed.keys()].sort(), expected.sort())
    for (const [id, item] of listed) {
      assert.ok(STATES.includes(item.state), `${id} reads no state: ${JSON.stringify(item.state)}`)
      assert.equal(item.module, `@dreamteamer/${id.split("/")[0]}`, `${id}: its module`)
    }
  })

  test("each key phase 3 names is declared by exactly one item, the expected one", () => {
    const listed = items(p)
    for (const [m, names] of Object.entries(EXPECTED))
      for (const [n, key] of Object.entries(names)) {
        const item = listed.get(`${m}/${n}`)
        assert.equal(item?.env ?? null, key, `${m}/${n} declares ${item?.env}`)
      }
    const keys = [...listed.values()].map(i => i.env).filter(Boolean)
    assert.equal(new Set(keys).size, keys.length, "no key is declared twice")
  })

  test("the plain listing names each of them with its state", () => {
    const r = dt(p, ["list", "env-setup-items"])
    assert.equal(r.status, 0, r.stderr)
    for (const [m, names] of Object.entries(EXPECTED))
      for (const n of Object.keys(names)) {
        const line = r.stdout.split("\n").find(l => l.startsWith(`${m}/${n} `))
        assert.ok(line, `${m}/${n} is not listed:\n${r.stdout}`)
        assert.ok(
          STATES.some(s => line.includes(`  ${s}  `)),
          `${m}/${n}: no state on its line: ${line}`
        )
      }
  })
})
