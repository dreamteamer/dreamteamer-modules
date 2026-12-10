// The connector's SETUP UNIT, `macos-voice-memos`: what `dt doctor` and `dt status` say about copying Apple Voice
// Memos on this Mac (setup contribution, version 1), for 0.4.0 (cr-modules-020 spec 18, as amended by 23.4).
//
// IT ONLY READS. `inspect` reads files under C (the placed helper's bytes for its sha256, this workspace's
// last-run.json, auto.json, tick.json, the spool's sidecars, the machine-id), the workspace's voice-memos-intake.json
// and .env, and where 0.1.x and 0.2.0 kept their helper, list and note. It runs, by `run` (a test hands in its own):
// `csrutil status` (whether macOS enforces the hardened runtime), `launchctl print` for this workspace's agent label
// and `launchctl print-disabled` (the Login Items switch) when the agent is on here, and `git status --porcelain --
// voice-memos-intake.json` when this Mac holds intake; and it reads the Mac's hardware id (`ioreg -rd1`, read only) to
// tell a Mac whose state came from another one. It starts no helper, opens no file of the Voice Memos store, makes no
// network call and asks nothing. `plan` is the same rows with no action; there is no `apply` and no input: placing the
// helper, granting it, switching the agent on and retiring 0.2.0's helper are a person's acts. Every fix is a command
// printed whole.
//
// No row prints a memo's title or a path under the store; the folder row names only this workspace's folder.
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnRun, systemProtection, type Run } from "./helper.ts"
import { layout, workspaceFiles, workspaceKey } from "./voiceMemos/paths.ts"
import { pinnedSha256, placedHelper, type RunNote } from "./voiceMemos/engine.ts"
import { agentLabel, readAuto } from "./voiceMemos/auto.ts"
import { INTAKE_FILE, readIntake, whoHolds } from "./voiceMemos/intake.ts"
import { machineState, readHardwareId, type HardwareReader } from "./voiceMemos/machine.ts"
import { findLegacy, named } from "./voiceMemos/legacy.ts"
import { printDisabled } from "./voiceMemos/parse.ts"
import { markerMismatch, markerOrNull } from "./voiceMemos/personal.ts"
import {
  chosenFolder,
  describeFolder,
  describeSetting,
  folderSetting,
  sameFolder,
  FOLDER_SETTING,
  STAR_FOLDER_LINE,
} from "./voiceMemos/folder.ts"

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

/** What a test replaces. */
export interface Options {
  platform?: string
  /** the commands the unit runs (csrutil, launchctl, git), each only to read */
  run?: Run
  /** this Mac's hardware id (ioreg by default) */
  hardware?: HardwareReader
  /** the helper's pinned sha256 (helper.lock.json by default) */
  pinned?: string | null
  uid?: number
  now?: () => number
}

export const UNIT_ID = "macos-voice-memos"
export const STEP_DRY_RUN = "dt run @dreamteamer/connectors-macos voice-memos-step --dry-run"
const SETUP = "a person, in a terminal of their own: npx dt-voice-memos setup"
const AFINFO = "/usr/bin/afinfo"
const SPOOL_STALE_MS = 3 * 86_400_000
const LAUNCHCTL = "launchctl"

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
/** An instant as the person's own clock reads it. */
const when = (at: string) => {
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? "an unknown time" : `${day(d)} ${two(d.getHours())}:${two(d.getMinutes())}`
}
const age = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

const sha256File = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")

/** The spool's whole items (a sidecar and its audio) by the instant each was copied, and how many are held. */
function spoolOf(files: ReturnType<typeof workspaceFiles>) {
  const items: number[] = []
  let names: string[] = []
  try {
    names = fs.readdirSync(files.spool)
  } catch {
    // no spool
  }
  for (const n of names) {
    const m = /^([A-Za-z0-9-]{1,64})\.json$/.exec(n)
    if (!m) continue
    const side = readJSON<{ ext?: unknown; copied?: unknown }>(path.join(files.spool, n), {})
    if (typeof side.ext !== "string" || !names.includes(`${m[1]}.${side.ext}`)) continue
    const at = typeof side.copied === "string" ? Date.parse(side.copied) : NaN
    items.push(Number.isNaN(at) ? fs.statSync(path.join(files.spool, n)).mtimeMs : at)
  }
  let held = 0
  try {
    held = fs.readdirSync(files.held).filter(n => n.endsWith(".json")).length
  } catch {
    // none held
  }
  return { items, held }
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
  const now = options.now ?? Date.now
  const h = env.HOME || os.homedir()
  const root = ctx.root
  const key = workspaceKey(root)
  const files = workspaceFiles(key, h)
  const uid = options.uid ?? process.getuid?.() ?? 0
  const pinned = options.pinned === undefined ? pinnedSha256() : options.pinned
  const checks: Check[] = [{ id: "macos.platform", status: "ready", title: "platform", detail: "macOS" }]

  // ── the tools a copy runs ───────────────────────────────────────────────────────────────────────
  const missing = [...(onPath(env, LAUNCHCTL) ? [] : [LAUNCHCTL]), ...(fs.existsSync(AFINFO) ? [] : ["afinfo"])]
  const ffmpeg =
    onPath(env, "ffmpeg") && onPath(env, "ffprobe") ? "" : " · ffmpeg is not on PATH: only a .qta memo needs it"
  checks.push(
    missing.length
      ? {
          id: "macos.tools",
          status: "blocked",
          title: "tools",
          detail: `${missing.join(", ")} not found${ffmpeg}`,
          fix: "put /usr/bin and /bin on PATH   (launchctl and afinfo ship with macOS)",
        }
      : { id: "macos.tools", status: "configured", title: "tools", detail: `launchctl, afinfo${ffmpeg}` }
  )

  // ── the helper: the one file a person grants Full Disk Access ──────────────────────────────────
  const helper = layout(h).helper
  const placed = placedHelper(h, pinned)
  const placedSha = placed !== "missing" && fs.lstatSync(helper).isFile() ? sha256File(helper) : null
  if (placed === "missing")
    checks.push({
      id: "macos.helper",
      status: "missing",
      title: "helper",
      detail: `not placed on this Mac (${helper})`,
      fix: `${SETUP}   (it places the package's helper and prints its path and sha256); then System Settings > Privacy & Security > Full Disk Access: add that one file and switch it on`,
    })
  else if (placed === "differs")
    checks.push({
      id: "macos.helper",
      status: "blocked",
      title: "helper",
      detail: `differs from the package's helper (${helper}${placedSha ? `, sha256 ${placedSha}` : ", not a file"}); every run refuses it`,
      fix: "a person removes that file and its Full Disk Access entry, then runs npx dt-voice-memos setup in a terminal of their own",
    })
  else
    checks.push({
      id: "macos.helper",
      status: "configured",
      title: "helper",
      detail: `helper 1, sha256 ${pinned}, equals the package's (${helper})`,
    })

  // ── what 0.1.x and 0.2.0 left ────────────────────────────────────────────────────────────────────
  const legacy = findLegacy({ env, root, home: h })
  const oldFiles = [...legacy.lists, ...(legacy.note ? [legacy.note] : [])]
  if (legacy.helpers.length > 0)
    checks.push({
      id: "macos.old-helper",
      status: "blocked",
      title: "earlier helper",
      detail: `${legacy.helpers.map(f => `an earlier helper at ${named(f)} (found at ${f.from})`).join("; ")}: it takes paths and reads every folder${oldFiles.length ? `; 0.2.0's list or note remains at ${oldFiles.map(f => f.path).join(", ")}` : ""}`,
      fix: `once the new helper has read the store (${STEP_DRY_RUN} exits 0): remove the Full Disk Access entry voice-memos-helper in System Settings, upgrade every workspace on this Mac to 0.4.0, then ${SETUP} and type RETIRE`,
    })
  else if (oldFiles.length > 0)
    checks.push({
      id: "macos.old-helper",
      status: "configured",
      title: "earlier helper",
      detail: `none; 0.2.0's list or note remains at ${oldFiles.map(f => f.path).join(", ")} (it holds file names, which hold titles)`,
      fix: `once every workspace on this Mac has run once: ${SETUP} and type FORGET`,
    })
  else checks.push({ id: "macos.old-helper", status: "ready", title: "earlier helper", detail: "none on this Mac" })

  // ── whether macOS enforces the hardening at all ────────────────────────────────────────────────
  // The hardened runtime keeps another program's code out of the helper only while System Integrity Protection is
  // on. This row reports the state; it never asks anyone to change it.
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

  // ── the folder this workspace reads (23.4): named, with its count; no other folder named ───────────
  const setting = folderSetting({ env, root })
  const folder = chosenFolder({ env, root })
  const said = describeSetting(setting)
  const note = readJSON<Partial<RunNote> | null>(files.lastRun, null)
  const ofThis = !!note && typeof note.folder === "string" && sameFolder(note.folder, folder)
  const star = ofThis && note?.star_folder === true ? `; ${STAR_FOLDER_LINE}` : ""
  if (ofThis && note?.outcome === "no-folder")
    checks.push({
      id: "macos.voice-memos-folder",
      status: "blocked",
      title: "Voice Memos folder",
      detail: `no folder named ${describeFolder(folder)} (the last run, ${when(String(note.instant))}, copied nothing)${star}`,
      fix: `create a Voice Memos folder of that name and move the meetings' memos into it, or set ${FOLDER_SETTING} in the workspace's .env to a folder's name as Voice Memos shows it (${FOLDER_SETTING}="*" reads every folder); then ${STEP_DRY_RUN}`,
    })
  else if (ofThis && note?.outcome === "bad-folder")
    checks.push({
      id: "macos.voice-memos-folder",
      status: "blocked",
      title: "Voice Memos folder",
      detail: `${FOLDER_SETTING} is not a folder name the helper takes (1 to 255 characters, no control character)`,
      fix: `set ${FOLDER_SETTING} in the workspace's .env to a folder's name as Voice Memos shows it; then ${STEP_DRY_RUN}`,
    })
  else if (ofThis && note?.outcome === "folder-held")
    checks.push({
      id: "macos.voice-memos-folder",
      status: "blocked",
      title: "Voice Memos folder",
      detail: `${said}: another workspace on this Mac reads it (${note.holder?.name ?? "another workspace"})`,
      fix: "in that workspace, a person: npx dt-voice-memos folder release; or give this workspace another folder",
    })
  else
    checks.push({
      id: "macos.voice-memos-folder",
      status: "configured",
      title: "Voice Memos folder",
      detail:
        ofThis && typeof note?.folder_memos === "number"
          ? `${said}, ${note.folder_memos} live memos${star}`
          : `${said} (not read yet)${star}`,
    })

  // ── access: what the last run proved, about the helper that is placed now ──────────────────────
  const access = (check: Omit<Check, "id" | "title">) =>
    checks.push({ id: "macos.voice-memos-access", title: "Voice Memos access", ...check })
  const prove = `${STEP_DRY_RUN}   (it reads the store through the helper, copies nothing, and records the result)`
  const how = note?.role === "tick" ? "the agent" : note?.dry_run ? "dry run" : "copy"
  if (!note || typeof note.instant !== "string")
    access({
      status: "unverified",
      detail: "no run recorded: whether the helper can read the store is not known",
      fix: prove,
    })
  else if (placed !== "ok")
    access({
      status: "unverified",
      detail: "no read by the package's helper is on record (the helper row says what is wrong)",
      fix: prove,
    })
  else if (!note.helper_sha256 || note.helper_sha256 !== placedSha)
    access({
      status: "unverified",
      detail: `the last run (${when(note.instant)}) was not by the helper placed now`,
      fix: prove,
    })
  else if (note.outcome === "ok" || note.outcome === "no-folder")
    access({
      status: "ready",
      detail: `last read ${when(note.instant)} (${how})${note.outcome === "ok" && note.counts ? ` · ${note.counts.copied} copied, ${note.counts.already} already, ${note.counts.unsettled + note.counts.absent} not ready yet` : ""}`,
      evidence: { at: note.instant },
    })
  else if (note.outcome === "refused")
    access({
      status: "missing",
      detail: `the helper's read of the store was refused at ${when(note.instant)}`,
      fix: `System Settings > Privacy & Security > Full Disk Access: add "${helper}" and switch it on; or, when its entry is already listed and on, switch it off and on; then ${STEP_DRY_RUN}`,
    })
  else if (note.outcome === "failed")
    access({
      status: "blocked",
      detail: `the last run failed at ${when(note.instant)}`,
      fix: `${STEP_DRY_RUN}   (and read what it prints)`,
    })
  else
    access({
      status: "unverified",
      detail: `the last run (${when(note.instant)}) did not read the store (${note.outcome})`,
      fix: prove,
    })

  // ── the agent, per Mac (12) ────────────────────────────────────────────────────────────────────
  const auto = readAuto(key, h)
  const machine = machineState(h, options.hardware ?? readHardwareId)
  const intake = readIntake(root)
  const who = whoHolds(intake, machine)
  const agent = (check: Omit<Check, "id" | "title">) =>
    checks.push({ id: "macos.voice-memos-auto", title: "automatic intake", ...check })
  if (!auto?.on) agent({ status: "configured", detail: "off on this Mac" })
  else {
    const label = agentLabel(key)
    const loaded = run(LAUNCHCTL, ["print", `gui/${uid}/${label}`]).status === 0
    const disabledList = run(LAUNCHCTL, ["print-disabled", `gui/${uid}`])
    const disabled =
      disabledList.status === 0 && printDisabled(disabledList.stdout).some(d => d.label === label && d.disabled)
    const tick = readJSON<{ last_tick?: { instant?: unknown; outcome?: unknown } }>(files.tick, {})
    const marker = markerOrNull(env, root)
    if (machine?.foreign)
      agent({
        status: "blocked",
        detail: "this Mac's state came from another Mac (a migration or a restore)",
        fix: "a person, here: npx dt-voice-memos auto on --take-over; or npx dt-voice-memos auto off on the other Mac",
      })
    else if (who.holds === "other")
      agent({
        status: "blocked",
        detail: `on here, but intake is held by ${who.holder?.name || "another Mac"}`,
        fix: "a person, here: npx dt-voice-memos auto off",
      })
    else if (!auto.node || !fs.existsSync(auto.node))
      agent({
        status: "blocked",
        detail: "the agent's node is missing",
        fix: "a person, in a terminal of their own: npx dt-voice-memos auto on",
      })
    else if (disabled)
      agent({
        status: "blocked",
        detail: "switched off in System Settings → General → Login Items",
        fix: "switch it on there: System Settings → General → Login Items → Allow in the Background",
      })
    else if (!loaded)
      agent({
        status: "missing",
        detail: "on here but not loaded",
        fix: "a person, in a terminal of their own: npx dt-voice-memos auto on",
      })
    else if (!sameFolder(auto.folder, folder))
      agent({
        status: "blocked",
        detail: `the agent reads ${describeFolder(auto.folder)}, .env says ${describeFolder(folder)}`,
        fix: "a person, in a terminal of their own: npx dt-voice-memos auto on, to change it",
      })
    else if (markerMismatch(auto.marker, marker))
      agent({
        status: "blocked",
        detail: `the agent leaves out titles starting with ${JSON.stringify(auto.marker)}, .env says ${JSON.stringify(marker)}`,
        fix: "a person, in a terminal of their own: npx dt-voice-memos auto on, to change it",
      })
    else {
      const t = tick.last_tick
      agent({
        status: "ready",
        detail: `on here, loaded, last tick ${typeof t?.instant === "string" ? `${when(t.instant)} ${String(t.outcome)}` : "none yet"}`,
      })
    }
  }

  // ── the intake Mac (11) ────────────────────────────────────────────────────────────────────────
  const intakeRow = (check: Omit<Check, "id" | "title">) =>
    checks.push({ id: "macos.voice-memos-intake", title: "intake Mac", ...check })
  if (intake.state === "unreadable")
    intakeRow({
      status: "blocked",
      detail: `the intake file cannot be read (${intake.reason})`,
      fix: `a person repairs ${INTAKE_FILE} in the workspace (git shows a conflict in it?), then commits it`,
    })
  else if (who.holds === "none")
    intakeRow({
      status: "configured",
      detail:
        "none named: every Mac copies by hand, and two Macs copying by hand can import one memo twice; npx dt-voice-memos auto on, on one Mac, names it",
    })
  else if (who.holds === "this") {
    const git = run("git", ["-C", root, "status", "--porcelain", "--", INTAKE_FILE])
    if (git.status === 0 && git.stdout.trim() !== "")
      intakeRow({
        status: "unverified",
        detail: `this Mac (${who.holder?.name}): written here, not committed`,
        fix: `commit and push ${INTAKE_FILE}, so the other Macs see it`,
      })
    else
      intakeRow({ status: "ready", detail: `this Mac (${who.holder?.name}) since ${when(String(who.holder?.since))}` })
  } else
    intakeRow({
      status: "configured",
      detail: `held by ${who.holder?.name || "another Mac"} since ${when(String(who.holder?.since))}`,
    })

  // ── the spool (10, 11.2) ───────────────────────────────────────────────────────────────────────
  const spool = spoolOf(files)
  const spoolRow = (check: Omit<Check, "id" | "title">) =>
    checks.push({ id: "macos.voice-memos-spool", title: "spool", ...check })
  const n = spool.items.length
  const oldest = n ? now() - Math.min(...spool.items) : 0
  if (n > 0 && who.holds === "other")
    spoolRow({
      status: "blocked",
      detail: `${n} copied while this Mac held intake, held elsewhere now`,
      fix: "a person, here: npx dt-voice-memos auto on --take-over; or npx dt-voice-memos spool discard",
    })
  else if (spool.held > 0)
    spoolRow({
      status: "unverified",
      detail: `${spool.held} held: their copies disagreed with the store twice`,
      fix: "npx dt-voice-memos recopy   (the next run copies them again)",
    })
  else if (n === 0) spoolRow({ status: "ready", detail: "empty" })
  else if (oldest > SPOOL_STALE_MS)
    spoolRow({
      status: "unverified",
      detail: `${n} to file; the oldest copy is older than 3 days`,
      fix: "/process-new-meetings on this Mac",
    })
  else spoolRow({ status: "configured", detail: `${n} to file, oldest ${age(oldest)}` })

  return { checks }
}

/** The same rows, no action and nothing to ask: this unit changes nothing, so there is nothing to plan. */
export function plan(
  ctx: SetupContext,
  _inputs: Record<string, unknown> = {},
  options: Options = {}
): { checks: Check[]; actions: never[]; needs: never[] } {
  return { checks: inspect(ctx, options).checks, actions: [], needs: [] }
}

export const SETUP_UNIT = Object.freeze({
  id: UNIT_ID,
  version: 1,
  inputs: [],
  inspect,
  plan,
})
