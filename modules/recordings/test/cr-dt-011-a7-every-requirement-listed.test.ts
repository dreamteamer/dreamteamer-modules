// cr-dt-011-a7-every-requirement-listed: `dt list env` lists one item, with a state, for each
// requirement phase 3 of the design names, for recordings and for connectors-macos: the listed set is the
// expected set, no more and no less.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, items, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

/** Each module's items by their `env` id (ESI D17): a key item is named its key, and the record carries `env` equal
 *  to it; anything else is a slug with no key. Phase 3's named keys are among them. */
const EXPECTED: Record<string, Record<string, string | null>> = {
  recordings: {
    TRANSCRIPTION_HOME: "TRANSCRIPTION_HOME",
    FILES_FOLDER: "FILES_FOLDER",
    INBOX_FOLDERS: "INBOX_FOLDERS",
    TRANSCRIPTION_LANGUAGE: "TRANSCRIPTION_LANGUAGE",
    ffmpeg: null,
    ffprobe: null,
    uv: null,
    "transcription-python-env": null,
    "whisper-model": null,
    "diarization-segmentation": null,
    "diarization-embedding": null,
    "whisper-cli": null,
    "transcription-gpu-weights": null,
  },
  // 0.4.0 (cr-modules-020): the helper ships built, so swiftc, sqlite3 and codesign are no requirements, and the store
  // is compiled into the helper (no VOICE_MEMOS_STORE) and read only through it (no VOICE_MEMOS_VIA_HELPER)
  "connectors-macos": {
    launchctl: null,
    "voice-memos-helper": null,
    "voice-memos-helper-disk-access": null,
    VOICE_MEMOS_FOLDER: "VOICE_MEMOS_FOLDER",
    VOICE_MEMOS_PERSONAL_MARKER: "VOICE_MEMOS_PERSONAL_MARKER",
    VOICE_MEMOS_INBOX: "VOICE_MEMOS_INBOX",
    VOICE_MEMOS_STATE: "VOICE_MEMOS_STATE",
    VOICE_MEMOS_HELPER_DIR: "VOICE_MEMOS_HELPER_DIR",
  },
}
const STATES = ["ready", "configured", "missing", "unverified", "blocked", "not-needed-here", "not needed here"]

describe("cr-dt-011 a7: every requirement is listed", () => {
  const p = pipeline(["recordings", "connectors-macos"], { path: `${standIns(["uv", "ffmpeg"])}:/usr/bin:/bin` })

  test("dt list env: the listed ids are the expected set, each with a state and its module", () => {
    const listed = items(p)
    const moduleOf = new Map(Object.entries(EXPECTED).flatMap(([m, names]) => Object.keys(names).map(n => [n, m])))
    assert.deepEqual([...listed.keys()].sort(), [...moduleOf.keys()].sort())
    for (const [id, item] of listed) {
      assert.ok(STATES.includes(item.state), `${id} reads no state: ${JSON.stringify(item.state)}`)
      assert.deepEqual(item.modules, [`@dreamteamer/${moduleOf.get(id)}`], `${id}: its modules`)
    }
  })

  test("each key phase 3 names is declared by exactly one item, the expected one", () => {
    const listed = items(p)
    for (const [m, names] of Object.entries(EXPECTED))
      for (const [n, key] of Object.entries(names)) {
        const item = listed.get(n)
        assert.equal(item?.env ?? null, key, `${m}: env/${n} declares ${item?.env}`)
      }
    const keys = [...listed.values()].map(i => i.env).filter(Boolean)
    assert.equal(new Set(keys).size, keys.length, "no key is declared twice")
  })

  test("the plain listing names each of them with its state", () => {
    const r = dt(p, ["list", "env"])
    assert.equal(r.status, 0, r.stderr)
    for (const [m, names] of Object.entries(EXPECTED))
      for (const n of Object.keys(names)) {
        const line = r.stdout.split("\n").find(l => l.startsWith(`${n} `))
        assert.ok(line, `${m}: env/${n} is not listed:\n${r.stdout}`)
        assert.ok(
          STATES.some(s => line.includes(`  ${s}  `)),
          `${m}: env/${n}: no state on its line: ${line}`
        )
      }
  })
})
