// The recordings SETUP UNIT — what `dt install`, `dt setup` and `dt status` drive (setup contribution,
// version 1). It owns the machine side of offline transcription: the two tools it needs on PATH (ffmpeg, uv),
// the Python venv, each model it fetches, and the one live proof that counts: a CPU transcription of a
// shipped synthetic clip (`lib/clip.wav`, generated speech, nobody's voice) that leaves a dated receipt.
//
// ONE CHECK PER REQUIREMENT, ONE ACTION PER FILE (cr-dt-011, ESI D8). Each of the module's env items that
// the unit performs names exactly one check and one action here: `recordings.ffmpeg` and `recordings.uv` (the
// venv waits on both), `recordings.venv` and `provision-venv`, and one check and one download per model —
// `whisper-model`, `diarization-segmentation`, `diarization-embedding` and, where the GPU pass can run,
// `recordings.gpu-weights` (the transcription-gpu-weights item) and the `recordings.whisper-cli` it waits on. Those two GPU-pass rows are optional: not there,
// they read configured with the reason, so they never hold the unit's line back. The keys TRANSCRIPTION_HOME, FILES_FOLDER and INBOX_FOLDERS are items the engine probes and
// writes into .env itself, so the unit asks for no input and writes no key; it only judges a home the person
// names (`--input TRANSCRIPTION_HOME=…`) before the engine writes it, so nothing is provisioned inside the
// workspace.
//
// THE ITEM IS THE ONE SOURCE OF A DOWNLOAD'S FACTS (ESI D11). The build writes the items' download blocks into
// dist/skills/transcribing-recordings/pins.json; the checks read the pinned revision and checksum from there,
// and no action title states a size — the engine prints the item's size, source, pin and licence at consent.
//
// Every command runs through `bin/transcribe.ts`, the node entry that reads the workspace `.env`, sets
// UV_PROJECT_ENVIRONMENT from TRANSCRIPTION_HOME and only then spawns uv — uv picks its environment
// before Python starts, so the variable cannot come from inside the Python code.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { packageRoot } from "./packageRoot.ts"

/** What the engine hands a setup unit. */
interface SetupContext {
  root: string
  env: NodeJS.ProcessEnv
  receiptDir?: string
}

/** The inputs the engine collects for this unit's items, keyed by their .env key; the unit reads only the home. */
interface Inputs {
  TRANSCRIPTION_HOME?: string
  [key: string]: unknown
}

/** One check row of `inspect`. */
interface Check {
  id: string
  status: string
  title: string
  detail: string
  fix?: string
  evidence?: Record<string, unknown>
}

/** An action of the plan, as `apply` receives it back. */
interface Action {
  id: string
  state?: string
  reason?: string
  command?: string[] | null
}

/** A download's facts as its item states them. */
export interface Pin {
  source: string
  size: number
  revision?: string
  checksum?: string
  licence: string
  files?: string[]
}

/** The machine the checks read, which a test sets: the GPU pass runs on Apple Silicon only. */
interface Machine {
  platform?: string
  arch?: string
}

export const UNIT_ID = "recordings"
const DEFAULT_HOME = path.join(os.homedir(), ".cache", "dreamteamer", "transcription")
const RECEIPT = "cpu-run.verified.json"
const SKILL = "transcribing-recordings"
const CPU_MODELS = ["whisper-model", "diarization-segmentation", "diarization-embedding"] as const
/** A download as the unit names it: its own check and action, and the id of the env item that pins it, by which
 *  the setup verb fetches it and pins.json keys it. A CPU-pass model's three names agree; the GPU pass's do not. */
interface Download {
  check: string
  action: string
  item: string
}
const cpuDownload = (m: (typeof CPU_MODELS)[number]): Download => ({
  check: `recordings.${m}`,
  action: `download-${m}`,
  item: m,
})
const GPU: Download = {
  check: "recordings.gpu-weights",
  action: "download-gpu-weights",
  item: "transcription-gpu-weights",
}

/** The download pins the build wrote from this module's env items, keyed by item id; {} when the package was not built. */
export function readPins(): Record<string, Pin> {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(packageRoot(import.meta.url), "dist", "skills", SKILL, "pins.json"), "utf8")
    )
  } catch {
    return {}
  }
}
const identity = (p: Pin) => p.checksum ?? p.revision

const onPath = (env: NodeJS.ProcessEnv, bin: string) =>
  (env.PATH ?? "").split(path.delimiter).some(d => {
    if (!d) return false
    try {
      fs.accessSync(path.join(d, bin), fs.constants.X_OK)
      return fs.statSync(path.join(d, bin)).isFile()
    } catch {
      return false
    }
  })
const expand = (p: string) => (p && (p === "~" || p.startsWith("~/")) ? path.join(os.homedir(), p.slice(1)) : p)
const homeOf = (ctx: SetupContext, inputs: Inputs = {}) =>
  expand(String(inputs.TRANSCRIPTION_HOME ?? ctx.env.TRANSCRIPTION_HOME ?? DEFAULT_HOME))
const exists = (p: string) => {
  try {
    fs.statSync(p)
    return true
  } catch {
    return false
  }
}
/** A regular file at that path, following a link — the hub cache's snapshots/<rev>/<file> is a link into blobs/, and a dangling one is an interrupted download. */
const isFileAt = (p: string) => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}
const sizeAt = (p: string) => {
  try {
    return fs.statSync(p).size
  } catch {
    return -1
  }
}
const readText = (p: string) => {
  try {
    return fs.readFileSync(p, "utf8").trim()
  } catch {
    return null
  }
}

/** Where each model lands under the transcription home — the same layout the skill's downloads.py writes. */
const where = {
  whisperRoot: (home: string) => path.join(home, "models", "whisper-ct2"),
  snapshot: (home: string, p: Pin) =>
    path.join(
      home,
      "models",
      "whisper-ct2",
      `models--${p.source.replace(/^huggingface\.co\//, "").replace("/", "--")}`,
      "snapshots",
      p.revision ?? ""
    ),
  seg: (home: string) => path.join(home, "models", "diarization", "segmentation.onnx"),
  emb: (home: string) => path.join(home, "models", "diarization", "embedding.onnx"),
  ggml: (home: string) => path.join(home, "models", "whisper-ggml", "ggml-ivrit-large-v3-turbo.bin"),
}
/** Whether any revision of the CPU model sits under the folder (a model.bin at some snapshot). */
const anyRevision = (root: string): boolean => {
  try {
    for (const repo of fs.readdirSync(root)) {
      const snaps = path.join(root, repo, "snapshots")
      for (const rev of exists(snaps) ? fs.readdirSync(snaps) : [])
        if (isFileAt(path.join(snaps, rev, "model.bin"))) return true
    }
  } catch {
    /* absent */
  }
  return false
}
const receiptOf = (ctx: SetupContext) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ctx.receiptDir, RECEIPT), "utf8"))
  } catch {
    return null
  }
}
/** This module's node entry, resolved from where this unit was loaded (the package, or a composed copy), relative to the workspace. */
function entry(root: string): string | null {
  let pkg: string | null = null
  try {
    pkg = packageRoot(import.meta.url)
  } catch {}
  const own = [
    ...(pkg ? [path.join(pkg, "dist", "bin", "transcribe.js")] : []),
    ...["../bin/transcribe.js", "../bin/recordings-transcribe.mjs", "../bin/transcribe.mjs"].map(rel =>
      fileURLToPath(new URL(rel, import.meta.url))
    ),
  ].find(f => fs.existsSync(f))
  return own ? path.relative(root, own).split(path.sep).join("/") : null
}
/** Apple Silicon: the one machine the GPU pass (whisper.cpp on Metal) runs on. */
const appleSilicon = (m: Machine) =>
  (m.platform ?? process.platform) === "darwin" && (m.arch ?? process.arch) === "arm64"
const fetchFix = (item: string) => `dt setup recordings --item ${item} --allow download`

/** A tool reads as the engine's own tool probe reads one (ffprobe, whisper-cli): ready on PATH, else missing. */
function toolCheck(env: NodeJS.ProcessEnv, bin: string): Check {
  return onPath(env, bin)
    ? { id: `recordings.${bin}`, status: "ready", title: bin, detail: "on PATH" }
    : {
        id: `recordings.${bin}`,
        status: "missing",
        title: bin,
        detail: `${bin} is not on PATH`,
        fix: `install ${bin} (macOS: brew install ${bin})`,
      }
}

/** A diarization file: whole, and beside the pin it was verified against. A file with no pin file was fetched before the pin. */
function pinnedFileCheck(id: string, title: string, file: string, p: Pin | undefined, item: string): Check {
  if (!p)
    return {
      id,
      status: "blocked",
      title,
      detail: "the package's pins.json is missing",
      fix: "reinstall @dreamteamer/recordings",
    }
  if (!isFileAt(file) || sizeAt(file) === 0)
    return { id, status: "missing", title, detail: "not downloaded", fix: fetchFix(item) }
  const verified = readText(file + ".pin")
  if (verified !== identity(p) || (p.checksum && sizeAt(file) !== p.size))
    return {
      id,
      status: "missing",
      title,
      detail:
        verified === null ? "on disk, not the pinned file (fetched before the pin)" : "on disk, not the pinned file",
      fix: fetchFix(item),
    }
  return { id, status: "configured", title, detail: "the pinned file is on disk" }
}

/** The GPU pass's weights, whole at their pinned size: the one thing that makes download-gpu-weights done. Not there,
 *  their row still reads configured (optional), so the plan reads this, never the row's status. */
function gpuWeightsWhole(home: string, pins: Record<string, Pin>): boolean {
  const gpu = pins[GPU.item]
  return Boolean(gpu) && sizeAt(where.ggml(home)) === gpu.size
}

/** FILES_FOLDER, which the files module's own unit still checks: read with that unit's own judgment, so the two
 *  rows read the same state (design, clarification 2). The engine's path probe would read a set folder that is
 *  not there as missing, where files reads it blocked. The value is never printed. */
function filesFolderCheck(env: NodeJS.ProcessEnv): Check {
  const base = { id: "recordings.files-folder", title: "Recordings archive folder" }
  const v = env.FILES_FOLDER
  if (!v || !v.trim())
    return {
      ...base,
      status: "missing",
      detail: "FILES_FOLDER is unset",
      fix: "dt setup recordings --item FILES_FOLDER --input FILES_FOLDER=<folder>",
    }
  let there = false
  try {
    there = fs.statSync(expand(v)).isDirectory()
  } catch {
    /* not there */
  }
  return there
    ? { ...base, status: "configured", detail: "set, and the folder exists" }
    : {
        ...base,
        status: "blocked",
        detail: "set, but the folder is not there (a drive not mounted, a path mistyped)",
        fix: "mount it, or dt setup recordings --item FILES_FOLDER --input FILES_FOLDER=<folder>",
      }
}

export function inspect(ctx: SetupContext, machine: Machine = {}): { checks: Check[] } {
  const env = ctx.env ?? {}
  const home = homeOf(ctx)
  const pins = readPins()
  const checks: Check[] = [toolCheck(env, "ffmpeg"), toolCheck(env, "uv"), filesFolderCheck(env)]
  checks.push(
    exists(path.join(home, "venv", "bin", "python"))
      ? {
          id: "recordings.venv",
          status: "configured",
          title: "python venv",
          detail: "present in the transcription home",
        }
      : {
          id: "recordings.venv",
          status: "missing",
          title: "python venv",
          detail: "not provisioned",
          fix: "dt setup recordings --item transcription-python-env --allow machine",
        }
  )
  const cpu = pins["whisper-model"]
  checks.push(
    !cpu
      ? {
          id: "recordings.whisper-model",
          status: "blocked",
          title: "CPU model",
          detail: "the package's pins.json is missing",
          fix: "reinstall @dreamteamer/recordings",
        }
      : isFileAt(path.join(where.snapshot(home, cpu), "model.bin"))
        ? {
            id: "recordings.whisper-model",
            status: "configured",
            title: "CPU model",
            detail: `on disk at the pinned revision ${cpu.revision.slice(0, 8)}`,
          }
        : {
            id: "recordings.whisper-model",
            status: "missing",
            title: "CPU model",
            detail: anyRevision(where.whisperRoot(home))
              ? `on disk at another revision, not the pinned ${cpu.revision.slice(0, 8)}`
              : "not downloaded",
            fix: fetchFix("whisper-model"),
          }
  )
  checks.push(
    pinnedFileCheck(
      "recordings.diarization-segmentation",
      "segmentation model",
      where.seg(home),
      pins["diarization-segmentation"],
      "diarization-segmentation"
    ),
    pinnedFileCheck(
      "recordings.diarization-embedding",
      "embedding model",
      where.emb(home),
      pins["diarization-embedding"],
      "diarization-embedding"
    )
  )
  // The GPU pass's two optional requirements have rows only where the GPU pass can run; elsewhere their items read
  // not needed here. Each is optional: transcription takes the CPU pass without it. Not there, a row reads
  // configured with the reason, never ready and never missing, so it never holds the unit's fold back (an optional
  // item never counts as missing in its unit's status line). whisper-cli is a check of the unit, not the engine's
  // probe, because download-gpu-weights waits on it (ESI D8: a precondition is split, never dropped).
  if (appleSilicon(machine)) {
    const cli = onPath(env, "whisper-cli")
    checks.push(
      cli
        ? { id: "recordings.whisper-cli", status: "ready", title: "whisper-cli", detail: "on PATH" }
        : {
            id: "recordings.whisper-cli",
            status: "configured",
            title: "whisper-cli",
            detail: "not on PATH; optional: without it transcription takes the CPU pass",
            fix: "brew install whisper-cpp",
          }
    )
    checks.push(
      gpuWeightsWhole(home, pins)
        ? {
            id: "recordings.gpu-weights",
            status: "configured",
            title: "GPU model",
            detail: "the pinned weights are on disk",
          }
        : {
            id: "recordings.gpu-weights",
            status: "configured",
            title: "GPU model",
            detail: cli
              ? "not downloaded; optional: without it transcription takes the CPU pass"
              : "not downloaded; optional: without it transcription takes the CPU pass, and the GPU pass also needs whisper-cli",
            // the download waits on whisper-cli, so the fix says so
            fix: cli ? fetchFix(GPU.item) : `brew install whisper-cpp, then ${fetchFix(GPU.item)}`,
          }
    )
  }
  const receipt = receiptOf(ctx)
  const models = [...(cpu ? [path.join(where.snapshot(home, cpu), "model.bin")] : []), where.seg(home), where.emb(home)]
  const newest = Math.max(0, ...models.filter(exists).map(p => fs.statSync(p).mtimeMs))
  const fresh = receipt && new Date(receipt.atMs ?? 0).getTime() >= newest
  checks.push(
    fresh
      ? {
          id: "recordings.cpu-run",
          status: "ready",
          title: "CPU run",
          detail: "the synthetic clip transcribed on this computer",
          evidence: { at: receipt.at },
        }
      : {
          id: "recordings.cpu-run",
          status: "unverified",
          title: "CPU run",
          detail: receipt ? "the receipt predates the models" : "never ran",
          fix: "dt setup recordings --verify --allow machine",
        }
  )
  return { checks }
}

/** Is `child` the same as, or inside, `parent`? Both real, absolute paths. */
function within(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}
/** The real path of `p`, or of its nearest existing ancestor joined with the missing remainder. */
function realish(p: string): string {
  const missing: string[] = []
  for (let d = path.resolve(p); ; d = path.dirname(d)) {
    try {
      return path.join(fs.realpathSync(d), ...missing.reverse())
    } catch (error) {
      if (error.code !== "ENOENT" || path.dirname(d) === d) throw error
      missing.push(path.basename(d))
    }
  }
}

/** Where a path really leads: a symlink is followed even when its target does not exist yet (a dangling
 *  link into the workspace is still a link into the workspace), then the deepest existing ancestor is resolved. */
function realTarget(p: string, depth = 8): string {
  const abs = path.resolve(p)
  try {
    if (depth > 0 && fs.lstatSync(abs).isSymbolicLink())
      return realTarget(path.resolve(path.dirname(abs), fs.readlinkSync(abs)), depth - 1)
  } catch {
    /* absent: resolve what exists above it */
  }
  return realish(abs)
}
/** The models and the venv must sit outside the workspace — compile and npm wipe what is inside it. The
 *  reason when the home resolves inside, else null; every action of the plan is gated on it. */
function homeInsideWorkspace(ctx: SetupContext, home: string): string | null {
  return within(realish(ctx.root), realTarget(expand(home)))
    ? "TRANSCRIPTION_HOME resolves inside the workspace — choose a folder outside it"
    : null
}

/** Whether TRANSCRIPTION_HOME's input is one the engine would write into .env: any value but the one .env holds.
 *  The unit's env is the shell's with .env filling what it lacks, so a value equal to the env's that the shell
 *  itself holds is not known to be in .env, and counts as given now. */
function givenNow(ctx: SetupContext, value: unknown): boolean {
  if (value === undefined) return false
  if (value !== ctx.env?.TRANSCRIPTION_HOME) return true
  return process.env.TRANSCRIPTION_HOME === value
}

export function plan(ctx: SetupContext, inputs: Inputs = {}, machine: Machine = {}) {
  const home = homeOf(ctx, inputs)
  const judged = { ...ctx, env: { ...ctx.env, TRANSCRIPTION_HOME: home } }
  const { checks } = inspect(judged, machine)
  const status = Object.fromEntries(checks.map(c => [c.id, c.status]))
  const ok = (id: string) => status[id] === "configured" || status[id] === "ready"
  const bin = entry(ctx.root)
  const tools = ok("recordings.ffmpeg") && ok("recordings.uv")
  const venv = tools && ok("recordings.venv")
  const inside = homeInsideWorkspace(ctx, home)
  // A home the person gives now is written into .env by the engine (the TRANSCRIPTION_HOME item), and that
  // write does not wait on this unit's actions. Refusing the plan is the one way to keep an inside home out of
  // .env, where every other reader of TRANSCRIPTION_HOME (the transcriber's own entry) would build inside the
  // workspace. The engine fills the input from the unit's env too, so a home .env already holds arrives here
  // as the input: it reads as blocked actions instead, so `dt setup` still lists them (the engine's write of a
  // value .env already holds is done, not run). Given now means a flag or a prompt (a value other than the
  // env's), or the shell's own environment, which the engine would copy into .env.
  if (inside && givenNow(ctx, inputs.TRANSCRIPTION_HOME)) throw new Error(`${inside} — nothing was written`)
  const gate = (pass: boolean, reason: string) =>
    inside ? { state: "blocked", reason: inside } : pass ? {} : { state: "blocked", reason }
  // the optional GPU weights read configured whether or not they are there: only their size makes the download done
  const have = (d: Download) => (d === GPU ? gpuWeightsWhole(home, readPins()) : ok(d.check))
  const download = (d: Download, title: string, detail: string, pass = venv, reason = "the venv first") => ({
    id: d.action,
    title,
    effects: [{ kind: "download", detail }],
    runBy: "engine",
    command: bin ? ["node", bin, "setup", d.item] : null,
    state: have(d) ? "done" : "ready",
    ...(have(d) && !inside ? {} : gate(pass, reason)),
  })
  const cli = onPath(ctx.env ?? {}, "whisper-cli")
  const actions = [
    {
      id: "provision-venv",
      title: "provision the pinned Python venv (uv sync)",
      effects: [{ kind: "machine", detail: "TRANSCRIPTION_HOME/venv — a Python environment from the skill's uv.lock" }],
      runBy: "engine",
      command: bin ? ["node", bin, "sync"] : null,
      state: ok("recordings.venv") ? "done" : "ready",
      ...gate(tools, "ffmpeg and uv must be on PATH first"),
    },
    download(
      cpuDownload("whisper-model"),
      "download the CPU pass's transcription model",
      "TRANSCRIPTION_HOME/models/whisper-ct2"
    ),
    download(
      cpuDownload("diarization-segmentation"),
      "download the speaker segmentation model",
      "TRANSCRIPTION_HOME/models/diarization/segmentation.onnx"
    ),
    download(
      cpuDownload("diarization-embedding"),
      "download the speaker embedding model",
      "TRANSCRIPTION_HOME/models/diarization/embedding.onnx"
    ),
    // only on Apple Silicon, the one machine the GPU pass runs on, and only once whisper-cli is there to run
    // it: the weights are worth nothing to a machine whose `auto` never picks the GPU pass
    ...(appleSilicon(machine)
      ? [
          download(
            GPU,
            "download the GPU pass's transcription model",
            "TRANSCRIPTION_HOME/models/whisper-ggml",
            venv && cli,
            venv ? "whisper-cli must be on PATH first (brew install whisper-cpp)" : "the venv first"
          ),
        ]
      : []),
    {
      id: "verify-cpu",
      title: "transcribe the synthetic clip on the CPU and keep the receipt",
      kind: "verify",
      effects: [
        {
          kind: "machine",
          detail: "one CPU transcription of lib/clip.wav; writes the receipt under .dreamteamer/setup/recordings/",
        },
      ],
      runBy: "engine",
      command: bin ? ["node", bin, "verify"] : null,
      state: status["recordings.cpu-run"] === "ready" ? "done" : "ready",
      ...gate(venv && CPU_MODELS.every(m => ok(`recordings.${m}`)), "the venv and the three CPU-pass models first"),
    },
  ]
  return { checks, actions, needs: [] as string[] }
}

export function apply(
  ctx: SetupContext,
  action: Action,
  inputs: Inputs = {}
): { ok: boolean; changed: string[]; message: string } {
  try {
    if (action.state === "done")
      return { ok: true, changed: [], message: `nothing to do — ${action.reason ?? "already done"}` }
    if (action.state && action.state !== "ready")
      return { ok: false, changed: [], message: action.reason ?? action.state }
    if (!action.command) return { ok: false, changed: [], message: "this module's node entry is not installed" }
    const env = { ...ctx.env, TRANSCRIPTION_HOME: homeOf(ctx, inputs) }
    const r = spawnSync(process.execPath, action.command.slice(1), {
      cwd: ctx.root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      timeout: 3_600_000,
    })
    // the engine redacts a failed apply's message (D67)
    if (r.status !== 0)
      return {
        ok: false,
        changed: [],
        message: `${action.command.slice(0, 3).join(" ")} exited ${r.status ?? r.error?.message}: ${(r.stderr ?? "").trim().split("\n").at(-1) ?? ""}`,
      }
    if (action.id === "verify-cpu") {
      const transcript = (r.stdout ?? "").trim()
      // the recognizer may split the made-up word ("dream teamer"); either spelling is the clip heard
      if (!/dream\s*-?\s*teamer/i.test(transcript))
        return {
          ok: false,
          changed: [],
          message: `the clip transcribed to ${JSON.stringify(transcript.slice(0, 80))} — "dreamteamer" was not heard; the models or the run are not right`,
        }
      fs.mkdirSync(ctx.receiptDir, { recursive: true })
      const file = path.join(ctx.receiptDir, RECEIPT)
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            what: "the synthetic clip transcribed on the CPU",
            clip: "lib/clip.wav",
            transcript,
            engine: "cpu",
            at: new Date().toISOString().slice(0, 10),
            atMs: Date.now(),
          },
          null,
          2
        ) + "\n"
      )
      return { ok: true, changed: [file], message: "transcribed on the CPU — receipt written" }
    }
    return { ok: true, changed: [], message: `${action.id}: done` }
  } catch (error) {
    return { ok: false, changed: [], message: error.message }
  }
}

export const SETUP_UNIT = Object.freeze({
  id: UNIT_ID,
  version: 1,
  inputs: [],
  inspect,
  plan,
  apply,
})
