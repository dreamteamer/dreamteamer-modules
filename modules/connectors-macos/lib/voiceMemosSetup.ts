// The connector's SETUP UNIT, `macos-voice-memos`: what `dt doctor` and `dt status` say about copying Apple
// Voice Memos on this Mac (setup contribution, version 1).
//
// IT ONLY READS. `inspect` looks at file metadata and the bytes of the helper (for a checksum), runs
// `codesign -dv` and `codesign -d --entitlements -` on it, runs `csrutil status` (which only reports whether System
// Integrity Protection is on, without which macOS does not enforce the hardened runtime), looks for the tools on PATH, reads VOICE_MEMOS_FOLDER
// with the package's one reader (lib/folderSetting.ts: the environment the engine hands it, then the workspace's
// .env, as the tool reads it), stats the folders VOICE_MEMOS_INBOX and VOICE_MEMOS_STATE name (never printing
// either), and reads the note the step left after its last run. It starts no
// helper, opens no file of the Voice Memos store, makes no network call and asks nothing. Every fix is a command
// a person runs, printed whole on its row.
//
// ONE ACTION: `build-helper` (cr-dt-011). It is planned only while nothing is at the helper's path, and `apply`
// refuses when anything is: a helper that is there is never rebuilt, because a new build voids its grant. It runs
// the tool's `build` verb, which builds with swiftc and signs with the hardened runtime, under the machine
// consent. Granting the helper Full Disk Access and signing a 0.1.x one again stay a person's acts: the grant is
// an env item of kind permission, performed by its owner, and this unit ships no action for it.
//
// No row reads the privacy database, so none can say an entry exists or is on: `ready` on the access row means
// that THIS helper (by checksum) read the store at the time shown. No row prints a memo's title or a path under
// the store: the note is read through `readLastRun`, which hands on only the counts line.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { folderSetting } from "./folderSetting.ts"
import { countsOf, helperPath, helperState, readLastRun, spawnRun, systemProtection, type Run } from "./helper.ts"

/** What the engine hands a setup unit. */
interface SetupContext {
  root: string
  env: Record<string, string | undefined>
  receiptDir?: string
}

/** One check row of `inspect`. The statuses are the engine's five; it reads `blocked` as unavailable. */
interface Check {
  id: string
  status: "ready" | "configured" | "unverified" | "missing" | "blocked"
  title: string
  detail: string
  fix?: string
  evidence?: Record<string, unknown>
}

/** What a test replaces: the platform, and the one command `inspect` runs. */
interface Options {
  platform?: string
  run?: Run
}

export const UNIT_ID = "macos-voice-memos"
/** The tool beside this unit (bin/ in the source, dist/bin/ in the package): its `build` verb is the build. */
const TOOL = fileURLToPath(new URL("../bin/dt-voice-memos", import.meta.url))
/** The tools a copy runs, each on its own row; swiftc builds the helper, so it counts only while there is none. */
const TOOLS = ["sqlite3", "launchctl", "codesign", "swiftc"] as const
const STEP_DRY_RUN = "dt run @dreamteamer/connectors-macos voice-memos-step --dry-run"

const onPath = (env: SetupContext["env"], bin: string) =>
  (env.PATH ?? "").split(path.delimiter).some(dir => {
    if (!dir) return false
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK)
      return fs.statSync(path.join(dir, bin)).isFile()
    } catch {
      return false
    }
  })
const two = (n: number) => String(n).padStart(2, "0")
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
/** A note's time as the person's own clock reads it. */
const when = (at: string) => {
  const d = new Date(at)
  return `${day(d)} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** The helper as a row names it. VOICE_MEMOS_HELPER_DIR's value is never printed (ESI, no value printed): set,
 *  the row names the key and the file, and `npx dt-voice-memos harden` prints the exact path the grant needs;
 *  unset, it names the item's declared default in its ~ form. `chmod` is the fix that makes it executable. */
function shownHelper(env: SetupContext["env"]): { name: string; grantee: string; chmod: string } {
  if (env.VOICE_MEMOS_HELPER_DIR) {
    const name = "the voice-memos-helper in the folder VOICE_MEMOS_HELPER_DIR names"
    const where = "npx dt-voice-memos harden, run with that VOICE_MEMOS_HELPER_DIR, prints its full path"
    return { name, grantee: `${name} (${where})`, chmod: `chmod u+x on ${name} (${where})` }
  }
  const rel = "Library/Application Support/dreamteamer/voice-memos-helper/voice-memos-helper"
  return { name: `~/${rel}`, grantee: `"~/${rel}"`, chmod: `chmod u+x ~/"${rel}"` }
}
/** A message with the helper's path, as the tool printed it, put as the row names the helper. */
const unvalued = (text: string, env: SetupContext["env"], helper: string) =>
  env.VOICE_MEMOS_HELPER_DIR
    ? text.split(helper).join(shownHelper(env).name).split(env.VOICE_MEMOS_HELPER_DIR).join("VOICE_MEMOS_HELPER_DIR")
    : text

/** The two path settings a copy writes through, each judged here rather than by the engine's env-var probe, which
 *  reads a key set empty as unset and never looks at a path. Unset, each falls back to its item's default and
 *  reads ready. Set empty (the tool would silently fall back), or to a path whose folder is not there, it reads
 *  missing. Every detail names the key, never the value (ESI, no value printed). */
const PATH_SETTINGS = [
  {
    id: "macos.voice-memos-inbox",
    key: "VOICE_MEMOS_INBOX",
    item: "VOICE_MEMOS_INBOX",
    title: "Voice Memos inbox",
    fallback: "the first INBOX_FOLDERS root",
    file: false,
  },
  {
    id: "macos.voice-memos-state",
    key: "VOICE_MEMOS_STATE",
    item: "VOICE_MEMOS_STATE",
    title: "Voice Memos copy record",
    fallback: "~/.local/state/dreamteamer/voice-memos-copied.tsv",
    file: true,
  },
] as const

function pathSettingCheck(s: (typeof PATH_SETTINGS)[number], ctx: SetupContext, home: string): Check {
  const base = { id: s.id, title: s.title }
  const fix = `dt setup ${UNIT_ID} --item ${s.item} --input ${s.key}=<${s.file ? "file" : "folder"}>`
  const value = ctx.env?.[s.key]
  if (value === undefined) return { ...base, status: "ready", detail: `${s.key} unset; falls back to ${s.fallback}` }
  if (value.trim() === "")
    return {
      ...base,
      status: "missing",
      detail: `${s.key} is set but empty; remove the line to fall back to ${s.fallback}, or give a ${s.file ? "file" : "folder"}`,
      fix,
    }
  const p = path.resolve(ctx.root, value.replace(/^~(?=$|\/)/, home))
  const isDir = (q: string) => {
    try {
      return fs.statSync(q).isDirectory()
    } catch {
      return false
    }
  }
  if (!s.file)
    return isDir(p)
      ? { ...base, status: "ready", detail: `${s.key} set, and the folder exists` }
      : { ...base, status: "missing", detail: `${s.key} names a folder that does not exist`, fix }
  // the copy record is written on the first copy, so its folder is what must be there; a folder is not a file
  if (isDir(p)) return { ...base, status: "missing", detail: `${s.key} names a folder, not a file`, fix }
  return isDir(path.dirname(p))
    ? { ...base, status: "ready", detail: `${s.key} set, and its folder exists` }
    : { ...base, status: "missing", detail: `${s.key} names a file whose folder does not exist`, fix }
}

export function inspect(ctx: SetupContext, options: Options = {}): { checks: Check[] } {
  const env = ctx.env ?? {}
  const platform = options.platform ?? process.platform
  if (platform !== "darwin")
    return {
      checks: [
        {
          id: "macos.platform",
          status: "configured",
          title: "platform",
          detail: "not a Mac, nothing to set up here; /fetch-voice-memos is skipped",
        },
      ],
    }
  const run = options.run ?? spawnRun(env)
  const home = env.HOME || os.homedir()
  const helper = helperPath(env, home)
  const state = helperState(helper, run)
  const shown = shownHelper(env)
  const checks: Check[] = [{ id: "macos.platform", status: "ready", title: "platform", detail: "macOS" }]

  // ── the tools a copy runs, one row each: swiftc only while there is no helper to build ──────────
  for (const bin of TOOLS) {
    const id = `macos.${bin}`
    if (onPath(env, bin)) checks.push({ id, status: "ready", title: bin, detail: "on PATH" })
    else if (bin === "swiftc" && state.present)
      checks.push({ id, status: "configured", title: bin, detail: "not on PATH, and not needed: the helper is built" })
    else
      checks.push({
        id,
        status: "blocked",
        title: bin,
        detail: bin === "swiftc" ? "swiftc is not on PATH: it builds the helper, once" : `${bin} is not on PATH`,
        fix:
          bin === "swiftc"
            ? "xcode-select --install   (Xcode's command-line tools)"
            : `put /usr/bin and /bin on PATH   (${bin} ships with macOS)`,
      })
  }

  // ── the helper: the one file a person grants Full Disk Access ─────────────────────────────────
  if (!state.present)
    checks.push({
      id: "macos.helper",
      status: "missing",
      title: "helper",
      detail: `not built on this Mac (${shown.name})`,
      fix: `dt setup ${UNIT_ID} --item voice-memos-helper --allow machine   (builds it once, signed with the hardened runtime); then System Settings > Privacy & Security > Full Disk Access: add that one file, ${shown.grantee}, and switch it on`,
    })
  else if (!state.executable)
    checks.push({
      id: "macos.helper",
      status: "blocked",
      title: "helper",
      detail: `there but not executable (${shown.name})`,
      fix: `${shown.chmod}   (never rebuild it: a new build voids its grant)`,
    })
  else
    checks.push({
      id: "macos.helper",
      status: "configured",
      title: "helper",
      detail: `${shown.name}${state.built ? ` · built ${day(state.built)}` : ""}`,
    })

  // ── its signature: no row while there is no helper ────────────────────────────────────────────
  if (state.present) {
    const flags = `flags: ${state.flags ?? "none"}`
    if (state.hardened)
      checks.push({
        id: "macos.helper-hardening",
        status: "configured",
        title: "helper hardening",
        detail: `signed with the hardened runtime (${flags})`,
      })
    else if (!onPath(env, "codesign"))
      checks.push({
        id: "macos.helper-hardening",
        status: "unverified",
        title: "helper hardening",
        detail: "not read: codesign is not on PATH, so the helper's signature cannot be shown",
        fix: "put /usr/bin on PATH   (codesign ships with macOS), then dt doctor",
      })
    else
      checks.push({
        id: "macos.helper-hardening",
        status: "blocked",
        title: "helper hardening",
        detail: state.entitlements
          ? `signed with entitlements, which is not hardened whatever its flags (${flags}): a program of this user could run its own code inside it`
          : `signed without the hardened runtime (${flags}): a program of this user could run its own code inside it`,
        fix: "a person, in a terminal of their own: npx dt-voice-memos harden --resign   (it asks for a typed word; a session never runs it), then switch the helper's Full Disk Access entry off and on",
      })
  }

  // ── whether macOS enforces the hardening at all ───────────────────────────────────────────────
  // The hardened runtime keeps another program's code out of the helper only while System Integrity Protection
  // is on. This row reports the state; it never asks anyone to change it.
  const sip = systemProtection(run)
  if (sip.state === "on")
    checks.push({
      id: "macos.system-protection",
      status: "configured",
      title: "system protection",
      detail: "System Integrity Protection is on, so macOS enforces the helper's hardened runtime",
    })
  else if (sip.state === "off")
    checks.push({
      id: "macos.system-protection",
      status: "blocked",
      title: "system protection",
      detail:
        "System Integrity Protection is off on this Mac, as macOS reports it: macOS does not enforce the hardened runtime here, so a program of this user can run its own code inside the helper and use its Full Disk Access grant",
      fix: "nothing in this package changes it, and the copy still runs; it is a setting of the Mac that its owner turns back on from macOS Recovery (Apple's guide: About System Integrity Protection on your Mac). Until then, on a Mac you do not control, take the helper's Full Disk Access entry away",
    })
  else
    checks.push({
      id: "macos.system-protection",
      status: "unverified",
      title: "system protection",
      detail: `macOS did not say whether System Integrity Protection is on (${sip.said || "no answer from csrutil status"}), so whether it enforces the helper's hardened runtime is not known`,
      fix: "/usr/bin/csrutil status   (it only reads; its first line says enabled or disabled), then dt doctor",
    })

  // ── which Voice Memos folders the pipeline's copy takes ───────────────────────────────────────
  const note = readLastRun(home)
  const folder = folderSetting({ env, root: ctx.root })
  const current = note !== null && state.present && note.helper_sha256 !== null && note.helper_sha256 === state.sha256
  if (current && note.outcome === "no-folder")
    checks.push({
      id: "macos.voice-memos-folder",
      status: "blocked",
      title: "Voice Memos folder",
      detail: `the last run (${when(note.at)}) found no Voice Memos folder of the name ${folder === null ? "it was given" : "VOICE_MEMOS_FOLDER gives"} and copied nothing`,
      fix: `set VOICE_MEMOS_FOLDER in the workspace's .env to a folder's name as the Voice Memos app shows it, or remove the line to copy every folder; then ${STEP_DRY_RUN}`,
    })
  else
    checks.push({
      id: "macos.voice-memos-folder",
      status: "configured",
      title: "Voice Memos folder",
      detail:
        // the setting's value is never printed (ESI): the row names the key that holds it
        folder !== null
          ? "only the folder VOICE_MEMOS_FOLDER names"
          : "every folder is copied; to copy only one, set VOICE_MEMOS_FOLDER=<its name> in the workspace's .env",
    })

  // ── where a copy writes: the inbox and the record of what was copied, never their values ───────
  for (const setting of PATH_SETTINGS) checks.push(pathSettingCheck(setting, ctx, home))

  // ── access: what the last run proved, about the helper that is on disk now ────────────────────
  const access = (check: Omit<Check, "id" | "title">) =>
    checks.push({ id: "macos.voice-memos-access", title: "Voice Memos access", ...check })
  const prove = `${STEP_DRY_RUN}   (it reads the store through the helper, copies nothing, and records the result)`
  if (!note)
    access({
      status: "unverified",
      detail: "no run recorded: whether the helper can read the store is not known",
      fix: prove,
    })
  else if (!state.present)
    access({ status: "unverified", detail: "the last run was with a helper that is no longer there", fix: prove })
  else if (note.helper_sha256 === null)
    access({
      status: "unverified",
      detail: `the last run (${when(note.at)}) names no helper, so it proves nothing about the one on disk now`,
      fix: prove,
    })
  else if (note.helper_sha256 !== state.sha256)
    access({
      status: "unverified",
      detail: `the helper on disk is not the one the last run (${when(note.at)}) used: it was built or signed since, and has not read the store yet`,
      fix: prove,
    })
  else if (note.outcome === "no-folder")
    // the helper read the store; the folder row above says what is wrong
    access({
      status: "ready",
      detail: `last read ${when(note.at)} (${note.dry_run ? "dry run" : "copy"}) · no folder of the set name, nothing copied`,
      evidence: { at: note.at },
    })
  else if (note.outcome === "ok") {
    const counts = countsOf(note.summary)
    access({
      status: "ready",
      detail: `last read ${when(note.at)} (${note.dry_run ? "dry run" : "copy"})${counts ? ` · ${counts.replace(/^voice memos /, "")}` : ""}`,
      evidence: { at: note.at },
    })
  } else if (note.outcome === "grant")
    access({
      status: "missing",
      detail: `the helper did not read the store at ${when(note.at)}`,
      fix: `System Settings > Privacy & Security > Full Disk Access: add ${shown.grantee} and switch it on; or, when its entry is already listed and on, switch it off and on; then ${STEP_DRY_RUN}`,
    })
  else if (note.outcome === "failed")
    access({
      status: "blocked",
      detail: `the last run failed at ${when(note.at)} with exit ${note.exit ?? "unknown"}`,
      fix: `${STEP_DRY_RUN}   (and read what it prints)`,
    })
  else {
    // refused: the step found a helper it would not start. Blocked while that still describes the helper.
    const still = note.outcome === "not-executable" ? !state.executable : !state.hardened
    if (still)
      access({
        status: "blocked",
        detail: `the last run was refused at ${when(note.at)}: the helper is ${note.outcome === "not-executable" ? "not executable" : "not hardened"}`,
        fix:
          note.outcome === "not-executable"
            ? `${shown.chmod}   (never rebuild it), then ${STEP_DRY_RUN}`
            : `a person, in a terminal of their own: npx dt-voice-memos harden --resign, then the helper's Full Disk Access entry off and on, then ${STEP_DRY_RUN}`,
      })
    else
      access({
        status: "unverified",
        detail: `the last run (${when(note.at)}) was refused for a reason that no longer holds; the helper has not read the store since`,
        fix: prove,
      })
  }
  return { checks }
}

/** An action of the plan, as `apply` receives it back. */
interface Action {
  id: string
  state?: string
  reason?: string
}
/** What a test replaces: the build itself. The default runs the tool's `build` verb with the unit's environment. */
export type Build = (ctx: SetupContext) => { status: number | null; stderr: string }
const toolBuild: Build = ctx => {
  const r = spawnSync(TOOL, ["build"], { cwd: ctx.root, env: ctx.env, encoding: "utf8", timeout: 600_000 })
  return { status: r.status, stderr: r.stderr ?? r.error?.message ?? "" }
}
/** Anything at the helper's path, a link that leads nowhere included. */
const there = (file: string) => {
  try {
    fs.lstatSync(file)
    return true
  } catch {
    return false
  }
}

/** The rows, and on a Mac one action: build the helper, only while nothing is at its path. */
export function plan(ctx: SetupContext, _inputs: Record<string, unknown> = {}, options: Options = {}) {
  const checks = inspect(ctx, options).checks
  if ((options.platform ?? process.platform) !== "darwin") return { checks, actions: [], needs: [] as string[] }
  const env = ctx.env ?? {}
  const helper = helperPath(env, env.HOME || os.homedir())
  const tools = ["swiftc", "codesign"].every(bin => onPath(env, bin))
  const action = {
    id: "build-helper",
    title: "build the Voice Memos helper and sign it with the hardened runtime",
    effects: [
      {
        kind: "machine",
        detail:
          "one program, voice-memos-helper, built with swiftc into its folder under the home; never over a helper that is there",
      },
    ],
    runBy: "engine",
    ...(there(helper)
      ? { state: "done", reason: "a helper is there; it is never rebuilt (a new build voids its grant)" }
      : tools
        ? { state: "ready" }
        : { state: "blocked", reason: "swiftc and codesign must be on PATH first (xcode-select --install)" }),
  }
  return { checks, actions: [action], needs: [] as string[] }
}

/** Build the helper, once: refused when anything is at its path, whatever the plan said. */
export function apply(
  ctx: SetupContext,
  action: Action,
  _inputs: Record<string, unknown> = {},
  build: Build = toolBuild
): { ok: boolean; changed: string[]; message: string } {
  if (action.id !== "build-helper") return { ok: false, changed: [], message: `no action ${action.id}` }
  if (action.state === "done") return { ok: true, changed: [], message: `nothing to do — ${action.reason ?? "done"}` }
  if (action.state && action.state !== "ready")
    return { ok: false, changed: [], message: action.reason ?? action.state }
  const env = ctx.env ?? {}
  const helper = helperPath(env, env.HOME || os.homedir())
  if (there(helper))
    return {
      ok: false,
      changed: [],
      message: "a helper is already at the helper's path: it is never rebuilt (a new build voids its grant)",
    }
  const r = build(ctx)
  if (r.status !== 0)
    return {
      ok: false,
      changed: [],
      message: unvalued(`the build exited ${r.status}: ${r.stderr.trim().split("\n").at(-1) ?? ""}`, env, helper),
    }
  if (!there(helper)) return { ok: false, changed: [], message: "the build exited 0 and left no helper" }
  return {
    ok: true,
    changed: [],
    message:
      "built the helper, signed with the hardened runtime; its Full Disk Access is the owner's act (dt setup macos-voice-memos --item voice-memos-helper-disk-access)",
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
