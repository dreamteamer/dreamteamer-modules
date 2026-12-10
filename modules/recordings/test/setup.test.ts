// The recordings SETUP UNIT — pure, with a fake home and PATH; and through the engine under test with
// stand-in uv and ffmpeg (no download, no venv, no network) in a virgin workspace, offline.
//
// cr-dt-011: one check per requirement and one action per file fetched, so each env item names exactly
// the check and the action that cover it (ESI D8). The keys TRANSCRIPTION_HOME, FILES_FOLDER and INBOX_FOLDERS
// are items the engine writes; the unit asks for none of them.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync, spawnSync } from "node:child_process"
import { SETUP_UNIT, inspect, plan, readPins } from "../lib/recordingsSetup.ts"
import {
  virginWorkspace,
  packedInto,
  run,
  cleanup,
  ENGINE_VERSION,
  engineMeets,
  closure,
} from "../../../tests/helpers/workspace.ts"

after(cleanup)
const made: string[] = []
after(() => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })))
const tmp = (p = "dtm-rec-") => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))
  made.push(d)
  return d
}
const PINS = readPins()
const pinId = (name: string) => PINS[name].checksum ?? PINS[name].revision
/** Where each model lives under a transcription home, as the unit and the skill both lay it out. */
const at = {
  snapshot: () =>
    path.join(
      "models",
      "whisper-ct2",
      `models--${PINS["whisper-model"].source.replace(/^huggingface\.co\//, "").replace("/", "--")}`,
      "snapshots",
      PINS["whisper-model"].revision
    ),
  seg: path.join("models", "diarization", "segmentation.onnx"),
  emb: path.join("models", "diarization", "embedding.onnx"),
  ggml: path.join("models", "whisper-ggml", "ggml-ivrit-large-v3-turbo.bin"),
}
/** Put a model where the checks look, as a whole, verified fetch leaves it. */
function place(home: string, what: "whisper" | "seg" | "emb" | "venv") {
  const write = (rel: string, body: string = "") => {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true })
    fs.writeFileSync(path.join(home, rel), body)
  }
  if (what === "venv") write("venv/bin/python")
  if (what === "whisper") write(path.join(at.snapshot(), "model.bin"))
  if (what === "seg") {
    write(at.seg, "synthetic")
    write(at.seg + ".pin", pinId("diarization-segmentation"))
  }
  if (what === "emb") {
    // the embedding is checked at its byte count too: a sparse file of that size stands for it
    write(at.emb)
    fs.truncateSync(path.join(home, at.emb), PINS["diarization-embedding"].size)
    write(at.emb + ".pin", pinId("diarization-embedding"))
  }
}
/** A PATH holding only the named stand-ins, each a shell script; uv's `setup <item>` makes what that item's check looks for. */
function fakeBins(names: string[]) {
  const dir = tmp("dtm-bin-")
  const H = '"$TRANSCRIPTION_HOME"'
  const setup = [
    `whisper-model) mkdir -p ${H}/${at.snapshot()} && : > ${H}/${at.snapshot()}/model.bin;;`,
    `diarization-segmentation) mkdir -p ${H}/models/diarization && echo x > ${H}/${at.seg} && printf %s '${pinId("diarization-segmentation")}' > ${H}/${at.seg}.pin;;`,
    `diarization-embedding) mkdir -p ${H}/models/diarization && dd if=/dev/zero of=${H}/${at.emb} bs=1 count=0 seek=${PINS["diarization-embedding"].size} 2>/dev/null && printf %s '${pinId("diarization-embedding")}' > ${H}/${at.emb}.pin;;`,
    `*) exit 9;;`,
  ].join(" ")
  for (const n of names)
    fs.writeFileSync(
      path.join(dir, n),
      n === "uv"
        ? `#!/bin/sh\ncase "$1" in sync) mkdir -p "$UV_PROJECT_ENVIRONMENT/bin" && : > "$UV_PROJECT_ENVIRONMENT/bin/python" && chmod +x "$UV_PROJECT_ENVIRONMENT/bin/python";; run) case "$4" in setup) echo "$5" >> ${H}/setup.log; case "$5" in ${setup} esac;; run) rec="$5"; printf "%s\\n%s\\n" "$(cat "$rec")" "testing one two three, this is a dreamteamer check" > "$rec";; esac;; esac; exit 0\n`
        : "#!/bin/sh\nexit 0\n",
      { mode: 0o755 }
    )
  return dir
}
function repo() {
  const root = tmp()
  execFileSync("git", ["init", "-q"], { cwd: root })
  fs.writeFileSync(path.join(root, ".gitignore"), ".env\n")
  return root
}
const ctxFor = (root: string, env: Record<string, string>) => ({
  root,
  env,
  tty: false,
  receiptDir: path.join(root, ".dreamteamer", "setup", "recordings"),
})
const INTEL = { platform: "darwin", arch: "x64" }
const SILICON = { platform: "darwin", arch: "arm64" }
const statusOf = (checks: { id: string; status: string }[]) => Object.fromEntries(checks.map(c => [c.id, c.status]))
const actionsOf = (p: any): Record<string, any> => Object.fromEntries(p.actions.map(a => [a.id, a]))
const CPU_DOWNLOADS = ["download-whisper-model", "download-diarization-segmentation", "download-diarization-embedding"]

describe("the unit, pure", () => {
  test("no input and version 1: the keys are items the engine writes", () => {
    assert.deepEqual(SETUP_UNIT.inputs, [])
    assert.equal(SETUP_UNIT.version, 1)
  })

  test("one check per requirement: a bare machine reads each tool, the venv and each model on its own row", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    const ctx = ctxFor(root, { PATH: fakeBins(["uv", "ffmpeg"]), TRANSCRIPTION_HOME: home })
    assert.deepEqual(
      inspect(ctx, INTEL).checks.map(c => [c.id, c.status]),
      [
        ["recordings.ffmpeg", "ready"],
        ["recordings.uv", "ready"],
        // the archive folder's item names this check, which judges FILES_FOLDER as the files unit does
        ["recordings.files-folder", "missing"],
        ["recordings.venv", "missing"],
        ["recordings.whisper-model", "missing"],
        ["recordings.diarization-segmentation", "missing"],
        ["recordings.diarization-embedding", "missing"],
        ["recordings.cpu-run", "unverified"],
      ],
      "off Apple Silicon the GPU pass's weights have no row: their item reads not needed here"
    )
    // on Apple Silicon the two optional GPU-pass rows read missing when not there; the engine's fold skips them
    assert.equal(statusOf(inspect(ctx, SILICON).checks)["recordings.whisper-cli"], "missing")
    assert.equal(statusOf(inspect(ctx, SILICON).checks)["recordings.gpu-weights"], "missing")
  })

  test("uv missing reads missing on its own row only; ffmpeg reads on its own", () => {
    const root = repo()
    const s = statusOf(
      inspect(ctxFor(root, { PATH: fakeBins(["ffmpeg"]), TRANSCRIPTION_HOME: tmp("dtm-home-") }), INTEL).checks
    )
    assert.equal(s["recordings.uv"], "missing")
    assert.equal(s["recordings.ffmpeg"], "ready")
    const rows = inspect(ctxFor(root, { PATH: fakeBins(["uv"]), TRANSCRIPTION_HOME: tmp("dtm-home-") }), INTEL).checks
    const ffmpeg = rows.find(c => c.id === "recordings.ffmpeg")
    assert.equal(ffmpeg.status, "missing")
    assert.match(ffmpeg.detail, /ffmpeg is not on PATH/)
    assert.match(ffmpeg.fix, /brew install ffmpeg/)
    assert.doesNotMatch(ffmpeg.detail, /\buv\b/)
  })

  test("the plan's preconditions: the venv waits on ffmpeg and uv, each download on the venv, the verify on the venv and the three CPU-pass models", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    const tools = fakeBins(["uv", "ffmpeg"])
    const planned = () => plan(ctxFor(root, { PATH: tools, TRANSCRIPTION_HOME: home }), {}, INTEL)
    assert.deepEqual(
      planned().actions.map((a: any) => a.id),
      ["provision-venv", ...CPU_DOWNLOADS, "verify-cpu"]
    )
    for (const only of [["uv"], ["ffmpeg"]]) {
      const by = actionsOf(plan(ctxFor(root, { PATH: fakeBins(only), TRANSCRIPTION_HOME: home }), {}, INTEL))
      assert.equal(by["provision-venv"].state, "blocked", `venv with only ${only}`)
      assert.match(by["provision-venv"].reason, /ffmpeg and uv/)
    }
    let by = actionsOf(planned())
    assert.equal(by["provision-venv"].state, "ready")
    assert.deepEqual(
      by["provision-venv"].effects.map(e => e.kind),
      ["machine"]
    )
    for (const d of CPU_DOWNLOADS) {
      assert.equal(by[d].state, "blocked", `${d} before the venv`)
      assert.match(by[d].reason, /the venv first/)
      assert.deepEqual(
        by[d].effects.map(e => e.kind),
        ["download"]
      )
      assert.deepEqual(
        by[d].command.slice(-2),
        ["setup", d.replace(/^download-/, "")],
        `${d} fetches only its own file`
      )
      assert.doesNotMatch(by[d].title, /\d\s*[GM]B/, `${d}: no size in the title — the item prints it at consent`)
    }
    assert.equal(by["verify-cpu"].state, "blocked")
    place(home, "venv")
    by = actionsOf(planned())
    assert.equal(by["provision-venv"].state, "done")
    for (const d of CPU_DOWNLOADS) assert.equal(by[d].state, "ready", d)
    assert.equal(by["verify-cpu"].state, "blocked")
    place(home, "whisper")
    place(home, "seg")
    by = actionsOf(planned())
    assert.equal(by["download-whisper-model"].state, "done")
    assert.equal(by["download-diarization-segmentation"].state, "done")
    assert.equal(by["verify-cpu"].state, "blocked", "the embedding is still missing")
    place(home, "emb")
    assert.equal(actionsOf(planned())["verify-cpu"].state, "ready")
    assert.equal(SETUP_UNIT.apply(ctxFor(root, {}), { id: "unknown", command: null }, {}).ok, false)
  })

  test("the GPU pass's weights are planned only on Apple Silicon, and fetched only once whisper-cli is there to use them", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    place(home, "venv")
    const withCli = fakeBins(["uv", "ffmpeg", "whisper-cli"])
    const ctx = ctxFor(root, { PATH: withCli, TRANSCRIPTION_HOME: home })
    assert.ok(!actionsOf(plan(ctx, {}, INTEL))["download-gpu-weights"])
    const noCli = ctxFor(root, { PATH: fakeBins(["uv", "ffmpeg"]), TRANSCRIPTION_HOME: home })
    const waiting = actionsOf(plan(noCli, {}, SILICON))["download-gpu-weights"]
    assert.equal(waiting.state, "blocked", "no whisper-cli: the weights would never be used")
    assert.match(waiting.reason, /whisper-cli must be on PATH first/)
    const row = inspect(noCli, SILICON).checks.find(c => c.id === "recordings.gpu-weights")
    assert.equal(row.status, "missing", "not there: missing, which the engine's fold skips for an optional item")
    assert.match(row.detail, /^not downloaded; the GPU pass also needs whisper-cli/)
    assert.match(
      row.fix,
      /^brew install whisper-cpp, then dt setup recordings --item transcription-gpu-weights --allow download$/
    )
    const gpu = actionsOf(plan(ctx, {}, SILICON))["download-gpu-weights"]
    assert.equal(gpu.state, "ready")
    assert.deepEqual(gpu.command.slice(-2), ["setup", "transcription-gpu-weights"])
    const gpuRow = () => inspect(ctx, SILICON).checks.find(c => c.id === "recordings.gpu-weights").detail
    assert.match(gpuRow(), /^not downloaded/)
    fs.mkdirSync(path.dirname(path.join(home, at.ggml)), { recursive: true })
    fs.writeFileSync(path.join(home, at.ggml), "truncated")
    assert.match(gpuRow(), /^not downloaded/, "a file at another size is not the pinned weights")
    assert.equal(actionsOf(plan(ctx, {}, SILICON))["download-gpu-weights"].state, "ready")
    fs.truncateSync(path.join(home, at.ggml), PINS["transcription-gpu-weights"].size)
    assert.equal(gpuRow(), "the pinned weights are on disk")
    assert.equal(actionsOf(plan(ctx, {}, SILICON))["download-gpu-weights"].state, "done")
  })

  test("the CPU model reads ready only at its pinned revision; another revision, a dangling hub link or a bare folder read missing", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    const ctx = ctxFor(root, { PATH: fakeBins(["uv", "ffmpeg"]), TRANSCRIPTION_HOME: home })
    const row = () => inspect(ctx, INTEL).checks.find(c => c.id === "recordings.whisper-model")
    const snap = path.join(home, at.snapshot())
    const other = path.join(path.dirname(snap), "0".repeat(40))
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, "model.bin"), "")
    assert.equal(row().status, "missing")
    assert.match(row().detail, /another revision/)
    assert.match(row().fix, /dt setup recordings --item whisper-model --allow download/)
    // the hub cache keeps snapshots/<rev>/model.bin as a link into blobs/: a present blob is the weights, a gone one is not
    const blobs = path.join(path.dirname(path.dirname(snap)), "blobs")
    fs.mkdirSync(blobs, { recursive: true })
    fs.mkdirSync(snap, { recursive: true })
    fs.writeFileSync(path.join(blobs, "abc123"), "weights")
    fs.symlinkSync(path.relative(snap, path.join(blobs, "abc123")), path.join(snap, "model.bin"))
    assert.equal(row().status, "configured")
    fs.rmSync(path.join(blobs, "abc123"))
    assert.equal(row().status, "missing", "a link whose blob is gone is an interrupted download")
  })

  test("a diarization file reads ready only beside the pin it was verified against, and the embedding only at its size", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    const ctx = ctxFor(root, { PATH: fakeBins(["uv", "ffmpeg"]), TRANSCRIPTION_HOME: home })
    const s = () => statusOf(inspect(ctx, INTEL).checks)
    place(home, "seg")
    place(home, "emb")
    assert.equal(s()["recordings.diarization-segmentation"], "configured")
    assert.equal(s()["recordings.diarization-embedding"], "configured")
    fs.rmSync(path.join(home, at.seg + ".pin"))
    assert.equal(s()["recordings.diarization-segmentation"], "missing", "a file fetched before the pin proves nothing")
    assert.match(
      inspect(ctx, INTEL).checks.find(c => c.id === "recordings.diarization-segmentation").detail,
      /not the pinned/
    )
    fs.writeFileSync(path.join(home, at.emb + ".pin"), "sha256:" + "0".repeat(64))
    assert.equal(s()["recordings.diarization-embedding"], "missing", "verified against another pin")
    place(home, "emb")
    fs.truncateSync(path.join(home, at.emb), 10)
    assert.equal(s()["recordings.diarization-embedding"], "missing", "a truncated file is not the pinned one")
  })

  test("the receipt makes the CPU run ready, unless it predates the models", () => {
    const root = repo(),
      home = tmp("dtm-home-")
    const ctx = ctxFor(root, { PATH: fakeBins(["uv", "ffmpeg"]), TRANSCRIPTION_HOME: home, FILES_FOLDER: home })
    for (const m of ["venv", "whisper", "seg", "emb"] as const) place(home, m)
    fs.mkdirSync(ctx.receiptDir, { recursive: true })
    fs.writeFileSync(
      path.join(ctx.receiptDir, "cpu-run.verified.json"),
      JSON.stringify({ at: "2026-11-13", atMs: Date.now() + 1000 })
    )
    const ready = inspect(ctx, INTEL).checks
    assert.ok(
      ready.every(c => ["ready", "configured"].includes(c.status)),
      JSON.stringify(ready.map(c => [c.id, c.status]))
    )
    assert.equal(ready.find(c => c.id === "recordings.cpu-run").evidence.at, "2026-11-13")
    fs.writeFileSync(path.join(ctx.receiptDir, "cpu-run.verified.json"), JSON.stringify({ at: "2020-01-01", atMs: 0 }))
    assert.equal(inspect(ctx, INTEL).checks.find(c => c.id === "recordings.cpu-run").status, "unverified")
  })

  test("a transcription home inside the workspace — even through a symlink from outside — blocks every action: compile and npm would wipe it", () => {
    const root = repo()
    const inside = path.join(root, "cache")
    fs.mkdirSync(inside)
    const link = path.join(tmp("dtm-link-"), "home")
    fs.symlinkSync(inside, link)
    const dangling = path.join(tmp("dtm-link-"), "home2")
    fs.symlinkSync(path.join(root, "not-yet"), dangling)
    const bins = fakeBins(["uv", "ffmpeg", "whisper-cli"])
    for (const home of [inside, link, dangling]) {
      // the home .env already holds, which the engine also passes as the item's input: every action listed,
      // blocked, naming the key and never the path (driven through the engine in cr-dt-011-cr1-inside-home)
      const p: any = plan(ctxFor(root, { PATH: bins, TRANSCRIPTION_HOME: home }), { TRANSCRIPTION_HOME: home }, SILICON)
      assert.ok(p.actions.length >= 5)
      for (const a of p.actions) {
        assert.equal(a.state, "blocked", `${a.id} for ${home}`)
        assert.match(a.reason, /TRANSCRIPTION_HOME resolves inside the workspace/)
        assert.ok(!a.reason.includes(home), "no item value is printed")
      }
      // a home the person gives now, other than the env's: the plan is refused, so the engine writes nothing
      assert.throws(
        () => plan(ctxFor(root, { PATH: bins }), { TRANSCRIPTION_HOME: home }, SILICON),
        (e: Error) =>
          /TRANSCRIPTION_HOME resolves inside the workspace.* — nothing was written$/.test(e.message) &&
          !e.message.includes(home)
      )
    }
    assert.ok(!fs.existsSync(path.join(root, ".env")), "nothing written")
  })

  test("the transcriber entry outside a workspace says so in one line, exit 2 — no stack trace", () => {
    const nowhere = tmp("dtm-nowhere-")
    const r = spawnSync(process.execPath, [new URL("../dist/bin/transcribe.js", import.meta.url).pathname, "sync"], {
      cwd: nowhere,
      encoding: "utf8",
    })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /not inside a dreamteamer workspace/)
    assert.doesNotMatch(r.stderr, /TypeError|at Object/)
  })
})

describe(
  "through the engine",
  {
    skip:
      !engineMeets("recordings") &&
      `needs engine ${JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).dreamteamer.engine}, this is ${ENGINE_VERSION}`,
  },
  () => {
    test("install with --allow download --allow machine provisions through the stand-ins, one file per download; --verify writes the receipt; status reads ready · verified; ffmpeg missing without it", () => {
      const root = virginWorkspace()
      const from = packedInto(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-from-")), ...closure("recordings"))
      const home = tmp("dtm-home-")
      fs.mkdirSync(path.join(root, "files"))
      // the keys the engine probes as items: set, so the fold reads only what the unit provisions
      fs.appendFileSync(
        path.join(root, ".env"),
        `TRANSCRIPTION_HOME=${home}\nFILES_FOLDER=${path.join(root, "files")}\nINBOX_FOLDERS=${tmp("dtm-inbox-")}\n`
      )
      // HOME is a temp dir, and the GPU pass's weights already sit at their pinned size (a sparse stand-in):
      // no default home and no GPU download on any machine (`--allow download` would otherwise fetch them on
      // Apple Silicon, where whisper-cli's stand-in is on PATH)
      fs.mkdirSync(path.dirname(path.join(home, at.ggml)), { recursive: true })
      fs.writeFileSync(path.join(home, at.ggml), "")
      fs.truncateSync(path.join(home, at.ggml), PINS["transcription-gpu-weights"].size)
      const env = {
        PATH: `${fakeBins(["uv", "ffmpeg", "ffprobe", "whisper-cli"])}:/usr/bin:/bin`,
        HOME: tmp("dtm-HOME-"),
      }
      const r = run(
        root,
        [
          "install",
          "@dreamteamer/recordings",
          "--from",
          from,
          "--allow",
          "download",
          "--allow",
          "machine",
          "--no-input",
        ],
        env
      )
      assert.equal(r.status, 0, r.stderr + r.stdout)
      assert.match(r.stdout, /✔ provision-venv/)
      for (const d of CPU_DOWNLOADS) assert.match(r.stdout, new RegExp(`✔ ${d}`))
      assert.deepEqual(
        fs.readFileSync(path.join(home, "setup.log"), "utf8").trim().split("\n"),
        ["whisper-model", "diarization-segmentation", "diarization-embedding"],
        "each download fetched its own file, once"
      )
      assert.match(run(root, ["status"], env).stdout, /recordings\s+configured\s+CPU run unverified/)
      const v = run(root, ["setup", "recordings", "--verify", "--allow", "machine", "--no-input"], env)
      assert.equal(v.status, 0, v.stderr + v.stdout)
      assert.match(v.stdout, /✔ recordings: ready · verified \d{4}-\d{2}-\d{2}/)
      assert.match(run(root, ["status"], env).stdout, /recordings\s+ready · verified/)
      assert.match(
        run(root, ["status"], { ...env, PATH: fakeBins(["uv", "whisper-cli"]) }).stdout,
        /recordings\s+configured\s+ffmpeg missing · ffprobe missing\s+→ install ffmpeg/
      )
    })
  }
)
