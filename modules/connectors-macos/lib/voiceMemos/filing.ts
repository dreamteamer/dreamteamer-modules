// Filing (spec 10.2): the step, under the Mac's lock, moves each whole spool item into the recordings inbox under
// Release 1's name, oldest first. The sidecar is the one place a memo's title is kept outside the inbox, from the
// copy until this filing removes it.
//
// For each item: write `<inbox>/meeting-recordings/<name>.m4a.part` (a `.qta` is converted there with
// `ffmpeg -map 0:a:0 -c copy`); when the sidecar says the copy's length was not checked at copy time,
// check it now with `ffprobe` against the store's duration; rename into place (a file already there with the same
// sha256: nothing written; with other bytes: ` (2)` and so on, as Release 1); then remove the spool item. A copy
// whose length disagrees is removed together with its line in the copied-ids list (`removeCopies`, the engine's),
// its retry time set 30 minutes ahead, and counted `disagreed`. Only a memo whose copies disagree twice with the
// same sha256 is moved to `held/` (its line kept, so no run copies it again) and counted `held`.
//
// Before anything is filed, each item's sidecar title is judged against the marker the step reads (9.7: the
// process's own variable, then the workspace's .env). The agent copies under the marker `auto on` recorded, so a
// marker set later can find a personal memo in the spool: such an item is never filed. Its audio and sidecar are
// removed (its line in the copied-ids list stays, so no run copies it again) and it is counted `personal`.
//
// Nothing here prints, and nothing it writes outside the inbox holds a title.
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { home as homeOf, workspaceFiles, workspaceKey } from "./paths.ts"
import { removeCopies, RETRY_MS } from "./engine.ts"
import type { Lock } from "./lock.ts"
import { isPersonal } from "./personal.ts"
import { errorLine } from "./errors.ts"

type Env = Record<string, string | undefined>

export const INBOX_SUBFOLDER = "meeting-recordings"
/** A name's bytes, at most (the extension and a ` (n)` come on top). */
export const NAME_BYTES = 200

export interface Filing {
  filed: number
  disagreed: number
  held: number
  /** items whose title is personal under the step's marker: removed from the spool, never filed */
  personal: number
  /** whole items still in the spool after the filing */
  in_spool: number
  /**
   * items left whole in the spool because ffmpeg or ffprobe, which filing them needs (a `.qta`, or a length still to
   * check), cannot be started on the step's PATH: not a disagreement, so their lines stay and the next step files them
   */
  waiting_ffmpeg: number
  /**
   * the filing stopped on an error it cannot go on from (the inbox folder cannot be written, the disk is full): the
   * error as errorLine says it (a code, never a path) and the inbox folder; what was not filed waits in the spool
   */
  stopped?: { error: string; folder: string }
}

interface Sidecar {
  id: string
  started: string | null
  duration: number | null
  title: string
  ext: string
  sha256: string
  length: "checked" | "unchecked"
}

// ── where, and under what name ─────────────────────────────────────────────────────────────────────

const expandHome = (p: string, env: Env) =>
  p === "~" || p.startsWith("~/") ? path.join(env.HOME ?? "", p.slice(1)) : p

/**
 * The recordings inbox root: VOICE_MEMOS_INBOX, else the first root of the workspace's `.env` line
 * `INBOX_FOLDERS=` (quoted across lines or not, comma- or newline-separated, `~` for the home), as Release 1 read it.
 */
export function inboxRoot({ env, root }: { env: Env; root: string | null | undefined }): string | null {
  const own = env.VOICE_MEMOS_INBOX?.trim()
  if (own) return expandHome(own, env)
  if (!root) return null
  let text: string
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8").replace(/^\uFEFF/, "")
  } catch {
    return null
  }
  const lines = text.split(/\r?\n/)
  let value: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:export\s+)?INBOX_FOLDERS\s*=(.*)$/.exec(lines[i])
    if (!m) continue
    let v = m[1].trim()
    const q = v[0]
    if ((q === '"' || q === "'") && !(v.length >= 2 && v.endsWith(q))) {
      // a quoted value that goes on over the next lines, to the line that closes it
      while (i + 1 < lines.length) {
        v += "\n" + lines[++i]
        if (lines[i].trimEnd().endsWith(q)) break
      }
    }
    v = v.trim()
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1)
    value = v
  }
  if (value === null) return null
  const first = value
    .split(/[,\n]/)
    .map(s => s.trim())
    .find(Boolean)
  return first ? expandHome(first, env) : null
}

const two = (n: number) => String(n).padStart(2, "0")

/** Cut a string to at most `bytes` UTF-8 bytes, never inside a character. */
function cutBytes(s: string, bytes: number): string {
  if (Buffer.byteLength(s) <= bytes) return s
  let out = ""
  for (const ch of s) {
    if (Buffer.byteLength(out + ch) > bytes) break
    out += ch
  }
  return out.trimEnd()
}

/**
 * Release 1's inbox name, without its extension: the title with `/` and `:` made `-` and spaces folded; a title
 * that starts with a date (`2026 11 17 0930 …`) is the name, any other gets the start's local day and time in
 * front (`2026-11-17 0930 <title>`), an empty one `memo`. At most 200 bytes.
 */
export function inboxName({ title, started }: { title: string; started: string | null }): string {
  const clean = String(title ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[/:]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
  if (/^[0-9]{4}[ ._-][0-9]{1,2}[ ._-][0-9]{1,2}/.test(clean)) return cutBytes(clean, NAME_BYTES)
  const at = started ? new Date(Date.parse(started)) : null
  const stamp =
    at && !Number.isNaN(at.getTime())
      ? `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}${two(at.getMinutes())}`
      : "0000-00-00 0000"
  return cutBytes(`${stamp} ${clean || "memo"}`, NAME_BYTES)
}

// ── small tools ────────────────────────────────────────────────────────────────────────────────────

const sha256File = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

function writeWhole(file: string, text: string) {
  const part = `${file}.part`
  const fd = fs.openSync(part, "w", 0o600)
  try {
    fs.writeSync(fd, text)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(part, file)
}

/** A tool that cannot be started at all (not on the PATH it is looked for on), as opposed to one that ran and failed. */
const NO_TOOL = "no-tool" as const
const notStarted = (r: { error?: Error }) => (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT"

/** The length ffprobe reads, in seconds, or null when it reads none; `no-tool` when ffprobe cannot be started. */
export function ffprobeDuration(file: string, env?: Env): number | null | typeof NO_TOOL {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file],
    {
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: env as NodeJS.ProcessEnv | undefined,
    }
  )
  if (notStarted(r)) return NO_TOOL
  if (r.status !== 0) return null
  const n = Number.parseFloat((r.stdout ?? "").trim())
  return Number.isFinite(n) ? n : null
}

/** A `.qta`'s first audio track into an `.m4a`, stream copied; false when ffmpeg could not; `no-tool` when it cannot start. */
function convertQta(from: string, to: string, env?: Env): boolean | typeof NO_TOOL {
  const r = spawnSync(
    "ffmpeg",
    ["-nostdin", "-loglevel", "error", "-y", "-i", from, "-map", "0:a:0", "-c", "copy", "-f", "ipod", to],
    { stdio: "ignore", timeout: 600_000, env: env as NodeJS.ProcessEnv | undefined }
  )
  if (notStarted(r)) return NO_TOOL
  return r.status === 0 && fs.existsSync(to)
}

/** The spool's whole items (sidecar and audio both there), oldest first. */
function wholeItems(spool: string): { sidecar: Sidecar; audio: string; json: string }[] {
  let names: string[]
  try {
    names = fs.readdirSync(spool)
  } catch {
    return []
  }
  const have = new Set(names)
  const out: { sidecar: Sidecar; audio: string; json: string }[] = []
  for (const n of names) {
    const m = /^([A-Za-z0-9-]{1,64})\.json$/.exec(n)
    if (!m) continue
    const s = readJSON<Partial<Sidecar> | null>(path.join(spool, n), null)
    if (!s || s.id !== m[1] || typeof s.sha256 !== "string" || (s.ext !== "m4a" && s.ext !== "qta")) continue
    const audio = `${m[1]}.${s.ext}`
    if (!have.has(audio)) continue
    out.push({ sidecar: s as Sidecar, audio: path.join(spool, audio), json: path.join(spool, n) })
  }
  const t = (s: Sidecar) => (s.started ? Date.parse(s.started) : 0) || 0
  return out.sort((a, b) => t(a.sidecar) - t(b.sidecar) || a.sidecar.id.localeCompare(b.sidecar.id))
}

/** How many whole items wait in this workspace's spool (a dry run's `to file`). */
export function spoolCount(key: string, h: string = homeOf()): number {
  return wholeItems(workspaceFiles(key, h).spool).length
}

/** A dry run's view of the spool under the step's marker: what would be filed, and what would be left out. */
export function spoolCounts(key: string, marker: string, h: string = homeOf()): { to_file: number; personal: number } {
  const items = wholeItems(workspaceFiles(key, h).spool)
  const personal = items.filter(i => isPersonal(i.sidecar.title, marker)).length
  return { to_file: items.length - personal, personal }
}

const keyOf = (workspace: string | { key: string }) =>
  typeof workspace === "string" ? workspaceKey(workspace) : workspace.key

// ── the filing ─────────────────────────────────────────────────────────────────────────────────────

/** File this workspace's spool into `<inbox>/meeting-recordings/`, under the Mac's lock (10.2). */
export function fileSpool(
  workspace: string | { key: string },
  {
    inbox,
    lock,
    marker,
    home,
    now = Date.now,
    env,
  }: { inbox: string; lock: Lock; marker: string; home?: string; now?: () => number; env?: Env }
): Filing {
  if (!lock || !lock.live()) throw new Error("filing needs the Mac's lock, held and live")
  const key = keyOf(workspace)
  const h = home ?? lock.home
  const files = workspaceFiles(key, h)
  const dest = path.join(inbox, INBOX_SUBFOLDER)
  const counts: Filing = { filed: 0, disagreed: 0, held: 0, personal: 0, in_spool: 0, waiting_ffmpeg: 0 }
  isPersonal("", marker) // an empty marker stops here, before anything is filed
  const all = wholeItems(files.spool)
  if (all.length === 0) return counts

  const retry = readJSON<Record<string, string>>(files.retry, {})
  const disagreedBefore = readJSON<Record<string, string>>(files.disagreed, {})
  const disagreedNow = { ...disagreedBefore }
  let retryChanged = false

  try {
    fileItems()
  } catch (e) {
    // an error the filing cannot go on from: said by its code, never its path (a path in the inbox holds a title);
    // what was not filed stays whole in the spool, and the next step files it
    counts.stopped = { error: errorLine(e), folder: dest }
  }

  if (retryChanged) writeWhole(files.retry, JSON.stringify(retry, null, 2) + "\n")
  if (JSON.stringify(disagreedNow) !== JSON.stringify(disagreedBefore))
    writeWhole(files.disagreed, JSON.stringify(disagreedNow, null, 2) + "\n")
  counts.in_spool = wholeItems(files.spool).length
  return counts

  function fileItems() {
    // the marker first, for every item, before anything is filed
    const items: typeof all = []
    for (const item of all) {
      if (!isPersonal(item.sidecar.title, marker)) {
        items.push(item)
        continue
      }
      fs.rmSync(item.audio, { force: true })
      fs.rmSync(item.json, { force: true })
      delete disagreedNow[item.sidecar.id]
      counts.personal++
    }
    if (items.length > 0) fs.mkdirSync(dest, { recursive: true })

    for (const { sidecar, audio, json } of items) {
      const stem = inboxName(sidecar)
      const part = path.join(dest, `${stem}.m4a.part`)
      fs.rmSync(part, { force: true })

      const disagree = () => {
        fs.rmSync(part, { force: true })
        if (disagreedNow[sidecar.id] === sidecar.sha256) {
          // the second disagreement with the same bytes: held for a person; its line stays, so no run copies it again
          fs.mkdirSync(files.held, { recursive: true, mode: 0o700 })
          fs.renameSync(json, path.join(files.held, path.basename(json)))
          fs.renameSync(audio, path.join(files.held, path.basename(audio)))
          delete disagreedNow[sidecar.id]
          counts.held++
          return
        }
        removeCopies(key, [sidecar.id], lock)
        retry[sidecar.id] = new Date(now() + RETRY_MS).toISOString()
        retryChanged = true
        disagreedNow[sidecar.id] = sidecar.sha256
        counts.disagreed++
      }

      // the spool's bytes are the ones the copy checked
      if (sha256File(audio) !== sidecar.sha256) {
        disagree()
        continue
      }
      // a tool filing needs that cannot be started is not a disagreement: the item waits, whole, with its line
      const waitForTool = () => {
        fs.rmSync(part, { force: true })
        counts.waiting_ffmpeg++
      }
      if (sidecar.ext === "qta") {
        const converted = convertQta(audio, part, env)
        if (converted === NO_TOOL) {
          waitForTool()
          continue
        }
        if (!converted) {
          disagree()
          continue
        }
      } else fs.copyFileSync(audio, part)

      if (sidecar.length !== "checked" && typeof sidecar.duration === "number") {
        const length = ffprobeDuration(part, env)
        if (length === NO_TOOL) {
          waitForTool()
          continue
        }
        if (length === null || Math.abs(length - sidecar.duration) > Math.max(2, sidecar.duration * 0.01)) {
          disagree()
          continue
        }
      }

      // into place: the same bytes already there (a filing that died after its rename) write nothing
      const sum = sha256File(part)
      let target: string | null = null
      let same = false
      for (let n = 1; ; n++) {
        const name = path.join(dest, n === 1 ? `${stem}.m4a` : `${stem} (${n}).m4a`)
        if (!fs.existsSync(name)) {
          target = name
          break
        }
        if (fs.statSync(name).isFile() && sha256File(name) === sum) {
          same = true
          break
        }
      }
      if (same) fs.rmSync(part, { force: true })
      else fs.renameSync(part, target as string)
      fs.rmSync(audio, { force: true })
      fs.rmSync(json, { force: true })
      delete disagreedNow[sidecar.id]
      counts.filed++
    }
  }
}
