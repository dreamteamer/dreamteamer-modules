// The connector's SETUP UNIT, `macos-voice-memos`: what `dt doctor` and `dt status` say about copying Apple
// Voice Memos on this Mac (setup contribution, version 1).
//
// IT ONLY READS. `inspect` looks at file metadata and the bytes of the helper (for a checksum), runs
// `codesign -dv` and `codesign -d --entitlements -` on it, runs `csrutil status` (which only reports whether System
// Integrity Protection is on, without which macOS does not enforce the hardened runtime), looks for the tools on PATH, reads VOICE_MEMOS_FOLDER
// with the package's one reader (lib/folderSetting.ts: the environment the engine hands it, then the workspace's
// .env, as the tool reads it), and reads the note the step left after its last run. It starts no
// helper, opens no file of the Voice Memos store, makes no network call and asks nothing. `plan` is the same
// rows with no action, and there is no `apply` and no input: building the helper, granting it and signing a
// 0.1.x one again are a person's acts, and `dt setup` can be run by a session. Every fix is a command a person
// runs, printed whole on its row.
//
// No row reads the privacy database, so none can say an entry exists or is on: `ready` on the access row means
// that THIS helper (by checksum) read the store at the time shown. No row prints a memo's title or a path under
// the store: the note is read through `readLastRun`, which hands on only the counts line.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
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
  const checks: Check[] = [{ id: "macos.platform", status: "ready", title: "platform", detail: "macOS" }]

  // ── the tools a copy runs: swiftc only while there is no helper to build ──────────────────────
  const needed = ["sqlite3", "launchctl", "codesign", ...(state.present ? [] : ["swiftc"])]
  const missing = needed.filter(bin => !onPath(env, bin))
  const ffmpeg = onPath(env, "ffmpeg") ? "" : " · ffmpeg is not on PATH: only a .qta memo needs it"
  if (missing.length) {
    const fixes = [
      ...(missing.includes("swiftc") ? ["xcode-select --install   (swiftc builds the helper, once)"] : []),
      ...(missing.some(bin => bin !== "swiftc")
        ? [`put /usr/bin and /bin on PATH   (${missing.filter(bin => bin !== "swiftc").join(", ")} ship with macOS)`]
        : []),
    ]
    checks.push({
      id: "macos.tools",
      status: "blocked",
      title: "tools",
      detail: `${missing.join(", ")} not on PATH${ffmpeg}`,
      fix: fixes.join("; "),
    })
  } else
    checks.push({
      id: "macos.tools",
      status: "configured",
      title: "tools",
      detail: `${needed.join(", ")} on PATH${ffmpeg}`,
    })

  // ── the helper: the one file a person grants Full Disk Access ─────────────────────────────────
  if (!state.present)
    checks.push({
      id: "macos.helper",
      status: "missing",
      title: "helper",
      detail: `not built on this Mac (${helper})`,
      fix: `npx dt-voice-memos --dry-run   (builds it once, signed with the hardened runtime, and prints its path); then System Settings > Privacy & Security > Full Disk Access: add that one file and switch it on`,
    })
  else if (!state.executable)
    checks.push({
      id: "macos.helper",
      status: "blocked",
      title: "helper",
      detail: `there but not executable (${helper})`,
      fix: `chmod u+x "${helper}"   (never rebuild it: a new build voids its grant)`,
    })
  else
    checks.push({
      id: "macos.helper",
      status: "configured",
      title: "helper",
      detail: `${helper}${state.built ? ` · built ${day(state.built)}` : ""}`,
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
      detail: `the last run (${when(note.at)}) found no Voice Memos folder of the name ${folder === null ? "it was given" : `"${folder}"`} and copied nothing`,
      fix: `set VOICE_MEMOS_FOLDER in the workspace's .env to a folder's name as the Voice Memos app shows it, or remove the line to copy every folder; then ${STEP_DRY_RUN}`,
    })
  else
    checks.push({
      id: "macos.voice-memos-folder",
      status: "configured",
      title: "Voice Memos folder",
      detail:
        folder !== null
          ? `only "${folder}"`
          : "every folder is copied; to copy only one, set VOICE_MEMOS_FOLDER=<its name> in the workspace's .env",
    })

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
      fix: `System Settings > Privacy & Security > Full Disk Access: add "${helper}" and switch it on; or, when its entry is already listed and on, switch it off and on; then ${STEP_DRY_RUN}`,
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
            ? `chmod u+x "${helper}"   (never rebuild it), then ${STEP_DRY_RUN}`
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
