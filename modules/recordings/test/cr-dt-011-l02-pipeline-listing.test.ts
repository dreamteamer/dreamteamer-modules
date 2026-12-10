// cr-dt-011-l02-pipeline-listing (line 2, the CLI part): with recordings and connectors-macos installed, `dt list`
// names each model download, the language setting and the grant with performer owner; `dt get` shows each
// download's four facts; and `dt setup macos-voice-memos --item <the grant>` names the helper's file name and no
// other program.
//
// The grant item is the owner's act: `dt setup` only shows it, with no --allow and no --authorize, and nothing
// is granted. PATH holds stand-ins only, so no tool of this machine is run.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import { cleanup } from "../../../tests/helpers/workspace.ts"
import { pipeline, standIns, dt, cleanupPipeline } from "./pipeline.ts"

after(cleanupPipeline)
after(cleanup)

const DOWNLOADS = ["whisper-model", "diarization-segmentation", "diarization-embedding", "transcription-gpu-weights"]
const GRANT = "voice-memos-helper-disk-access"

describe(
  "cr-dt-011 line 2: the pipeline's requirements, listed",
  { skip: process.platform !== "darwin" && "the grant is macOS only" },
  () => {
    const p = pipeline(["recordings", "connectors-macos"], {
      path: `${standIns(["uv", "ffmpeg", "ffprobe", "sqlite3", "launchctl", "codesign"])}:/usr/bin:/bin`,
    })
    const listing = () => {
      const r = dt(p, ["list", "env"])
      assert.equal(r.status, 0, r.stderr)
      return r.stdout.split("\n")
    }
    const line = (id: string) => listing().find(l => l.startsWith(`${id} `))

    test("dt list names each model download, the language setting, and the grant with performer owner", () => {
      for (const d of DOWNLOADS) assert.match(line(d) ?? "", /\scache\s/, `env/${d}`)
      assert.match(line("TRANSCRIPTION_LANGUAGE") ?? "", /Transcription language\s.*\senv-var\s.*\soptional\s/)
      const grant = line(GRANT) ?? ""
      assert.match(grant, /\spermission\s/, grant)
      assert.match(grant, /\sowner\s*$/, `the grant's performer is the owner: ${grant}`)
    })

    test("dt get shows each download's source, size, revision or checksum, and licence", () => {
      for (const d of DOWNLOADS) {
        const r = dt(p, ["get", `env/${d}`])
        assert.equal(r.status, 0, r.stderr)
        const block = r.stdout.slice(r.stdout.indexOf("download:"))
        assert.ok(r.stdout.includes("download:"), `${d}: no download block`)
        for (const fact of ["source", "size", "licence"])
          assert.match(block, new RegExp(`^\\s+${fact}:`, "m"), `${d}: ${fact}`)
        assert.match(block, /^\s+(revision|checksum):/m, `${d}: revision or checksum`)
        // the same facts, read as data: the values are well formed
        const json = dt(p, ["get", `env/${d}`, "--json"])
        assert.equal(json.status, 0, json.stderr)
        const facts = JSON.parse(json.stdout).download
        assert.match(facts.source, /^(huggingface\.co|github\.com)\/\S+$/, `${d}: source`)
        assert.ok(Number.isInteger(facts.size) && facts.size > 0, `${d}: size`)
        assert.ok(facts.revision || facts.checksum, `${d}: revision or checksum`)
        assert.ok(String(facts.licence ?? "").trim(), `${d}: licence`)
        for (const v of [facts.source, String(facts.size), facts.revision ?? facts.checksum])
          assert.ok(r.stdout.replace(/\s+/g, " ").includes(v), `${d}: dt get shows ${v}`)
      }
    })

    test("the grant names dt-voice-memos-helper as the one program to switch on, and is not performed", () => {
      const r = dt(p, ["setup", "macos-voice-memos", "--item", GRANT, "--no-input"])
      const out = r.stdout + r.stderr
      assert.equal(r.status, 0, out)
      const said = out.split("\n").find(l => l.includes(`item:${GRANT}`))
      assert.ok(said, `the grant is not shown:\n${out}`)
      assert.match(said, /\(the owner's act\)/)
      assert.doesNotMatch(out, new RegExp(`✔ item:${GRANT}`), "nothing was performed")
      // every program the grant tells the owner to add or switch on is the helper's file, by its name
      const named = [...said.matchAll(/(?:switch on|add the file)\s+([\w.-]+)/g)].map(m => m[1])
      assert.ok(named.length >= 2, `the grant names its program: ${said}`)
      // connectors-macos 0.4.0 (cr-modules-020): the prebuilt helper's file is dt-voice-memos-helper
      for (const n of named) assert.equal(n, "dt-voice-memos-helper", `the grant names ${n}: ${said}`)
      assert.match(said, /no other program|that one file only/)
      assert.doesNotMatch(said, /\.app\b|\/Applications\/|\/usr\/bin\/|Terminal\.app|iTerm/)
      assert.ok(!said.includes(p.home), "the helper is named by its file name, not by a path")
    })
  }
)
