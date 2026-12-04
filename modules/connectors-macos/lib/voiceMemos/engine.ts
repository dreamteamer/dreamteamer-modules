// The copy engine and its one list (spec section 9): the one code path that copies, whoever starts it — the agent's
// tick, the step, or a person's `npx dt-voice-memos`. Under the Mac's one lock it recovers what a dead run left,
// lists the folder through the helper, chooses by id (never by date), exports, checks each copy, spools it whole,
// and only then appends its line to copied.tsv. THIS FILE ALONE opens copied.tsv for writing (class CopiedList):
// the append, and the two together-removals (`removeCopies`), plus the seed from 0.2.0's list.
//
// Nothing here prints, and nothing it writes holds a title but a spool item's sidecar (line 10).
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { home as homeOf, layout, workspaceFiles, workspaceKey } from "./paths.ts"
import { acquire, unreadableLock, type AcquireOptions, type Lock } from "./lock.ts"
import { launchdLauncher, type Launcher } from "./launcher.ts"
import { isPersonal, personalMarker } from "./personal.ts"
import { afinfoDuration } from "./parse.ts"
import { chosenFolder, helperFolderArgs, isEveryFolder, sameFolder, validFolderName } from "./folder.ts"
import { errorLine } from "./errors.ts"

type Env = Record<string, string | undefined>
type Files = ReturnType<typeof workspaceFiles>

export { DEFAULT_FOLDER } from "./folder.ts"
export const AFINFO = "/usr/bin/afinfo"
/** At most this many ids per export (the helper's own limit). */
export const BATCH = 50
/** A copy that disagreed is tried again after this long. */
export const RETRY_MS = 30 * 60_000
/** The helper's settle age (7.4): a memo changed less than this long ago is unsettled. */
export const SETTLE_MS = 120_000

export type Role = "tick" | "step" | "manual"
export type Outcome =
  | "ok"
  | "busy"
  | "refused"
  | "failed"
  | "no-folder"
  | "bad-folder"
  | "folder-held"
  | "no-helper"
  | "helper-differs"
  | "lock-unreadable"

export interface Counts {
  copied: number
  already: number
  personal: number
  unsettled: number
  absent: number
  disagreed: number
  before_intake: number
  in_spool: number
}
export interface RunNote {
  instant: string
  role: Role
  outcome: Outcome
  folder: string
  counts: Counts
  dry_run?: boolean
  /** why a run that is not ok stopped: the helper's outcome or the launch's (never a title or a store path) */
  reason?: string
  /** the workspace that holds the folder on this Mac (folder-held) */
  holder?: { key: string; name: string | null }
  /** the earliest instant a memo counted unsettled may be settled (12.3) */
  settle_at?: string | null
  /** how many live memos the list answered for the folder (the doctor's folder row), when it listed */
  folder_memos?: number
  /** whether the store holds a folder named exactly `*` (spec 23.1), when it listed */
  star_folder?: boolean
  /** the scope widened (spec 23.4, 9.4): how many memos the new scope held before the change, left for --since */
  widened?: { from: string[]; left: number }
  /** how many lines of 0.2.0's lists could not be read when this run seeded copied.tsv from them (13 step 3) */
  legacy_skipped?: number
  /**
   * the memos `before intake` leaves out because they started before the previous holder's `until` (9.4): in the
   * folder scope, not personal, not in this workspace's copied list; that Mac may have filed them, and the step says so
   */
  left_to_previous?: number
  /** the Mac's lock folder, when it cannot be read (lock-unreadable) */
  lock?: string
  /** the sha256 of the helper this run would start (the pin): the doctor's access row vouches only for that helper */
  helper_sha256?: string | null
}

export interface RunOptions {
  /** the workspace root, or (for the agent's tick, which cannot read the workspace) its key */
  workspace: string | { key: string; name?: string }
  role: Role
  dryRun?: boolean
  /** a person's `--since <YYYY-MM-DD>`: also copy the baseline's memos started on or after that local day */
  since?: string
  now?: () => number
  launcher?: Launcher
  home?: string
  env?: Env
  /** VOICE_MEMOS_FOLDER, else the workspace's .env, else Meetings; `*` is every folder */
  folder?: string
  /** VOICE_MEMOS_PERSONAL_MARKER, else the workspace's .env line, else Personal */
  marker?: string
  /** how long a step or a person waits for a live lock (120 s); a tick never waits */
  waitMs?: number
  /** the previous intake holder's `until` (11.1): memos started before it are left out of `before intake` */
  previousUntil?: string
  /** write the baseline again from this run's list (an `auto on` that newly takes intake, and `--take-over`, 9.4) */
  rebaseline?: boolean
  /** 0.2.0's list (at its default path and where VOICE_MEMOS_STATE points), seeded into copied.tsv at this
   * workspace's first run here (13) */
  legacyList?: string | string[]
  /** the helper's pinned sha256 (helper.lock.json by default); only for the default launcher */
  pinned?: string | null
  lockOptions?: Omit<AcquireOptions, "waitMs" | "home">
  /** called at each named point of a run (a test's kill points) */
  at?: (point: string) => void
}

interface Memo {
  id: string
  started: string | null
  duration: number | null
  title: string
  ext: string
  size: number
  file_state: string
  shared_instant: number
}

// ── small file tools ───────────────────────────────────────────────────────────────────────────────

const ensureDir = (d: string) => fs.mkdirSync(d, { recursive: true, mode: 0o700 })

function fsyncDir(dir: string) {
  let fd: number | null = null
  try {
    fd = fs.openSync(dir, "r")
    fs.fsyncSync(fd)
  } catch {
    // a folder that cannot be opened for fsync is still renamed into
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

/** Write a file whole: a `.part` beside it, fsync, rename, fsync the folder. */
function writeWhole(file: string, data: string | Buffer) {
  const part = `${file}.part`
  const fd = fs.openSync(part, "w", 0o600)
  try {
    fs.writeSync(fd, typeof data === "string" ? Buffer.from(data) : data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(part, file)
  fsyncDir(path.dirname(file))
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    return fallback
  }
}

const sha256File = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
const iso = (ms: number) => new Date(ms).toISOString()
const localDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
const localDayStart = (day: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) throw new Error(`--since takes a day, YYYY-MM-DD: ${JSON.stringify(day)}`)
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
}

/** Remove everything inside a folder, not the folder (the helper made it and checks it is a real one). */
function emptyFolder(dir: string) {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  for (const n of names) fs.rmSync(path.join(dir, n), { recursive: true, force: true })
}

// ── copied.tsv: the one list, and its one writer ──────────────────────────────────────────────────

/**
 * `<uuid>\t<YYYY-MM-DD>\t<sha256 of the copy>\n`, append-only. A last line without its newline (a kill or a power
 * loss mid-append) is cut away before the file is read, so the next append never joins onto it.
 */
class CopiedList {
  file: string
  constructor(file: string) {
    this.file = file
  }

  lines(): string[] {
    let text: string
    try {
      text = fs.readFileSync(this.file, "utf8")
    } catch {
      return []
    }
    if (text.length > 0 && !text.endsWith("\n")) {
      const keep = text.lastIndexOf("\n") + 1
      const fd = fs.openSync(this.file, "r+")
      try {
        fs.ftruncateSync(fd, Buffer.byteLength(text.slice(0, keep)))
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      text = text.slice(0, keep)
    }
    return text.split("\n").filter(Boolean)
  }

  ids(): Set<string> {
    return new Set(this.lines().map(l => l.split("\t")[0]))
  }

  append(line: string) {
    this.lines()
    ensureDir(path.dirname(this.file))
    const fd = fs.openSync(this.file, "a", 0o600)
    try {
      fs.writeSync(fd, `${line}\n`)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  }

  rewriteWithout(ids: Set<string>): number {
    const all = this.lines()
    const keep = all.filter(l => !ids.has(l.split("\t")[0]))
    writeWhole(this.file, keep.map(l => `${l}\n`).join(""))
    return all.length - keep.length
  }

  seed(entries: [string, string][]): number {
    const have = this.ids()
    let added = 0
    for (const [id, day] of entries) {
      if (have.has(id)) continue
      this.append(`${id}\t${day}\t-`)
      have.add(id)
      added++
    }
    return added
  }
}
// end CopiedList

const copiedOf = (files: Files) => new CopiedList(files.copied)

/**
 * The ids every OTHER workspace on this Mac has copied (their copied.tsv, read only): one memo goes into one
 * workspace on this Mac, so a run never copies an id another workspace's list holds, whatever claims were released
 * and taken meanwhile (9.6; test-stage finding: claims swapped between two workspaces filed one memo into both).
 */
function copiedElsewhere(h: string, key: string): Set<string> {
  const ids = new Set<string>()
  let keys: string[] = []
  try {
    keys = fs.readdirSync(layout(h).state).filter(n => /^[0-9a-f]{12}$/.test(n) && n !== key)
  } catch {
    return ids
  }
  for (const k of keys) {
    let text = ""
    try {
      text = fs.readFileSync(workspaceFiles(k, h).copied, "utf8")
    } catch {
      continue
    }
    for (const line of text.split("\n")) {
      const id = line.split("\t")[0]
      if (id && line.includes("\t")) ids.add(id)
    }
  }
  return ids
}

// ── the spool ──────────────────────────────────────────────────────────────────────────────────────

interface Sidecar {
  id: string
  started: string | null
  duration: number | null
  title: string
  ext: string
  sha256: string
  length: "checked" | "unchecked"
  copied: string
}

/** Each spool item by id: its sidecar's and its audio's file names (the folder `held/` aside). */
function spoolItems(dir: string): Map<string, { sidecar?: string; audio?: string }> {
  const items = new Map<string, { sidecar?: string; audio?: string }>()
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return items
  }
  for (const n of names) {
    const m = /^([A-Za-z0-9-]{1,64})\.(json|m4a|qta)$/.exec(n)
    if (!m) continue
    const item = items.get(m[1]) ?? {}
    if (m[2] === "json") item.sidecar = n
    else item.audio = n
    items.set(m[1], item)
  }
  return items
}

const wholeSidecar = (file: string): Sidecar | null => {
  const s = readJSON<Partial<Sidecar> | null>(file, null)
  return s && typeof s.id === "string" && typeof s.sha256 === "string" && typeof s.ext === "string"
    ? (s as Sidecar)
    : null
}

/**
 * 9.3 step 1, under the lock: remove a dead run's helper outputs (a list result holds the folder's titles) and its
 * `.part` files; remove a spool item missing its sidecar or its audio; list again a whole item whose line is gone.
 */
function recover(files: Files, l: ReturnType<typeof layout>) {
  for (const d of [l.run, l.export, l.tmp]) emptyFolder(d)
  let names: string[] = []
  try {
    names = fs.readdirSync(files.spool)
  } catch {
    return
  }
  for (const n of names) if (n.endsWith(".part")) fs.rmSync(path.join(files.spool, n), { force: true })
  const copied = copiedOf(files)
  const listed = copied.ids()
  for (const [id, item] of spoolItems(files.spool)) {
    const sidecar = item.sidecar ? wholeSidecar(path.join(files.spool, item.sidecar)) : null
    if (!sidecar || !item.audio || sidecar.id !== id || item.audio !== `${id}.${sidecar.ext}`) {
      for (const n of [item.sidecar, item.audio]) if (n) fs.rmSync(path.join(files.spool, n), { force: true })
      continue
    }
    if (!listed.has(id)) {
      copied.append(
        `${id}\t${sidecar.started ? localDay(Date.parse(sidecar.started)) : "0000-00-00"}\t${sidecar.sha256}`
      )
      listed.add(id)
    }
  }
}

const inSpool = (files: Files) => [...spoolItems(files.spool).values()].filter(i => i.sidecar && i.audio).length

// ── the folder claim (9.6, and amendment A's `*`, 23.4) ───────────────────────────────────────────

export type Claims = Record<string, { key: string; name: string | null }>

/**
 * The workspace on this Mac (not `key`) that holds a claim overlapping `folder`, or null. `*` overlaps every folder:
 * a workspace claiming `*` is refused while another holds any folder, and one claiming a name while another holds `*`.
 */
export function folderHolder(claims: Claims, folder: string, key: string): { key: string; name: string | null } | null {
  const f = folder.normalize("NFC")
  for (const [held, by] of Object.entries(claims)) {
    if (!by || by.key === key) continue
    if (isEveryFolder(f) || isEveryFolder(held) || held.normalize("NFC") === f)
      return { key: by.key, name: by.name ?? null }
  }
  return null
}

/**
 * null when this workspace may read the folder (and, unless only checking, claims it); else the workspace that holds
 * it. With `follow` (a step's or a person's run, which reads the workspace's setting), this workspace's claims on any
 * other folder are freed, but the one its agent still reads (auto.json's, until `auto on` runs again): a workspace's
 * claim follows its setting (test-stage finding: a changed setting kept the old folder held).
 */
function claimFolder(
  file: string,
  folder: string,
  key: string,
  name: string | null,
  { check = false, follow = false, agentFolder = null as string | null } = {}
): { key: string; name: string | null } | null {
  const claims = readJSON<Claims>(file, {})
  const f = folder.normalize("NFC")
  const other = folderHolder(claims, f, key)
  if (other) return other
  if (check) return null
  let changed = false
  if (follow)
    for (const [held, by] of Object.entries(claims))
      if (by?.key === key && !sameFolder(held, f) && !(agentFolder !== null && sameFolder(held, agentFolder))) {
        delete claims[held]
        changed = true
      }
  if (!claims[f]) {
    claims[f] = { key, name }
    changed = true
  }
  if (changed) {
    ensureDir(path.dirname(file))
    writeWhole(file, JSON.stringify(claims, null, 2) + "\n")
  }
  return null
}

const workspaceName = (root: string | null) => {
  if (!root) return null
  const pkg = readJSON<{ name?: unknown } | null>(path.join(root, "package.json"), null)
  return typeof pkg?.name === "string" ? pkg.name : null
}

// ── the placed helper ──────────────────────────────────────────────────────────────────────────────

/** The helper's pinned sha256: helper.lock.json of the package this file belongs to (or beside an installed copy). */
export function pinnedSha256(): string | null {
  let d = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 5; i++) {
    for (const f of [path.join(d, "helper", "helper.lock.json"), path.join(d, "helper.lock.json")]) {
      const lock = readJSON<{ sha256?: unknown } | null>(f, null)
      if (typeof lock?.sha256 === "string") return lock.sha256
    }
    d = path.dirname(d)
  }
  return null
}

/** Whether the helper placed under C is there and is the pinned one (8): the default launcher starts no other. */
export function placedHelper(h: string, pinned: string | null): "missing" | "differs" | "ok" {
  const file = layout(h).helper
  let st: fs.Stats
  try {
    st = fs.lstatSync(file)
  } catch {
    return "missing"
  }
  if (!st.isFile() || !pinned) return "differs"
  return sha256File(file) === pinned ? "ok" : "differs"
}

// ── one run ────────────────────────────────────────────────────────────────────────────────────────

let jobs = 0
const jobId = (role: Role) => `${role}-${process.pid}-${++jobs}-${crypto.randomBytes(3).toString("hex")}`

const zero = (): Counts => ({
  copied: 0,
  already: 0,
  personal: 0,
  unsettled: 0,
  absent: 0,
  disagreed: 0,
  before_intake: 0,
  in_spool: 0,
})

/** The length afinfo reads, or null when it reads none (the check is then made at filing). */
function afinfoLength(file: string): number | null {
  const r = spawnSync(AFINFO, [file], { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] })
  return r.status === 0 ? afinfoDuration(r.stdout ?? "") : null
}

/** One run of the copy engine (9.3). Throws only on a setting that cannot be (an empty marker). */
export async function runCopy(o: RunOptions): Promise<RunNote> {
  const env = o.env ?? process.env
  const h = o.home ?? homeOf(env)
  const now = o.now ?? Date.now
  const at = o.at ?? (() => {})
  const root = typeof o.workspace === "string" ? o.workspace : null
  const key = typeof o.workspace === "string" ? workspaceKey(o.workspace) : o.workspace.key
  const name = typeof o.workspace === "string" ? workspaceName(root) : (o.workspace.name ?? null)
  const files = workspaceFiles(key, h)
  const l = layout(h)
  const folder = o.folder ?? chosenFolder({ env, root })
  const marker = o.marker ?? personalMarker(env, root)
  isPersonal("", marker) // an empty marker stops here, before anything is read
  const counts = zero()
  const helperSha = o.pinned === undefined ? pinnedSha256() : o.pinned
  let legacySkipped = 0
  let leftToPrevious = 0
  const note = (outcome: Outcome, extra: Partial<RunNote> = {}): RunNote => ({
    instant: iso(now()),
    role: o.role,
    outcome,
    folder,
    counts,
    helper_sha256: helperSha ?? null,
    ...(o.dryRun ? { dry_run: true } : {}),
    ...(legacySkipped > 0 ? { legacy_skipped: legacySkipped } : {}),
    ...(leftToPrevious > 0 ? { left_to_previous: leftToPrevious } : {}),
    ...extra,
  })
  const writeNote = (n: RunNote) => {
    try {
      ensureDir(files.dir)
      writeWhole(files.lastRun, JSON.stringify(n, null, 2) + "\n")
    } catch (e) {
      // a note that cannot be written (a full disk) does not hide the run's outcome from its caller
      if (!isFsError(e)) throw e
    }
    return n
  }
  const stampTick = (outcome: string, listInstant: number, settleAt: number | null = null) => {
    ensureDir(files.dir)
    const tick = readJSON<Record<string, unknown>>(files.tick, {})
    writeWhole(
      files.tick,
      JSON.stringify(
        {
          ...tick,
          last_list: { instant: iso(listInstant), outcome },
          settle_at: settleAt === null ? null : iso(settleAt),
          counts,
        },
        null,
        2
      ) + "\n"
    )
  }

  // a name the helper would refuse, before the lock and before any helper starts
  if (!validFolderName(folder)) return note("bad-folder")

  let launcher = o.launcher
  if (!launcher) {
    const state = placedHelper(h, o.pinned === undefined ? pinnedSha256() : o.pinned)
    if (state === "missing") return note("no-helper")
    if (state === "differs") return writeNote(note("helper-differs"))
    launcher = launchdLauncher({ home: h, key })
  }

  const lock = await acquire(o.role, key, {
    ...o.lockOptions,
    waitMs: o.waitMs ?? (o.role === "tick" ? 0 : 120_000),
    home: h,
  })
  if (!lock) {
    const unreadable = unreadableLock(h)
    return writeNote(unreadable ? note("lock-unreadable", { lock: unreadable }) : note("busy"))
  }
  try {
    ensureDir(files.dir)
    const agent = readJSON<{ on?: unknown; folder?: unknown }>(files.auto, {})
    const holder = claimFolder(l.folders, folder, key, name, {
      check: !!o.dryRun,
      follow: root !== null,
      agentFolder: agent.on === true && typeof agent.folder === "string" ? agent.folder : null,
    })
    if (holder) return writeNote(note("folder-held", { holder }))
    launcher.recover?.() // a dead run's one-shot helper jobs, booted out and their plists removed
    if (o.dryRun) for (const d of [l.run, l.export, l.tmp]) emptyFolder(d)
    else recover(files, l)
    if (!o.dryRun && o.legacyList && !fs.existsSync(files.baseline))
      for (const list of ([] as string[]).concat(o.legacyList)) legacySkipped += seedFromLegacy(key, list, h).skipped

    // list
    const job = jobId(o.role)
    const listed = await launcher("list", `${job}-l`, helperFolderArgs(folder))
    at("listed")
    const listInstant = now()
    if (listed.outcome !== "answered" || listed.result?.outcome !== "ok") {
      const helperSaid = listed.result?.outcome
      const outcome: Outcome = helperSaid === "refused" ? "refused" : "failed"
      stampTick(outcome, listInstant)
      return writeNote(note(outcome, { reason: String(helperSaid ?? listed.outcome) }))
    }
    if (listed.result.folder?.exists !== true) {
      stampTick("no-folder", listInstant)
      // the `*` folder is still said when the setting names no folder (test-stage finding: the line vanished)
      const star = typeof listed.result.star_folder === "boolean" ? { star_folder: listed.result.star_folder } : {}
      return writeNote(note("no-folder", star))
    }
    const memos: Memo[] = Array.isArray(listed.result.memos) ? listed.result.memos : []
    const seen = {
      folder_memos: memos.length,
      ...(typeof listed.result.star_folder === "boolean" ? { star_folder: listed.result.star_folder } : {}),
    }

    // baseline (9.4): the settled ids when intake starts here, and the scopes it covers (23.4)
    let baseline: Set<string>
    let widened: RunNote["widened"]
    const settledIds = () => memos.filter(m => m.file_state === "settled").map(m => m.id)
    const prior = readBaseline(files.baseline)
    if (!prior || o.rebaseline) {
      baseline = new Set(settledIds())
      if (!o.dryRun) writeBaseline(files.baseline, baseline, [folder])
    } else if (prior.scopes === null) {
      // a baseline written before it recorded its scope covers the folder read now (nothing was published so)
      baseline = prior.ids
      if (!o.dryRun) writeBaseline(files.baseline, baseline, [folder])
    } else if (covers(prior.scopes, folder)) {
      baseline = prior.ids
    } else {
      // the scope widened: every settled memo the new scope holds now that no covered scope held joins the baseline,
      // so a memo older than the change is copied only with --since (one more list per covered folder, no copy)
      const before = new Set<string>()
      for (const [i, s] of prior.scopes.entries()) {
        const old = await launcher("list", `${job}-w${i}`, helperFolderArgs(s))
        if (old.outcome !== "answered" || old.result?.outcome !== "ok") {
          const helperSaid = old.result?.outcome
          const outcome: Outcome = helperSaid === "refused" ? "refused" : "failed"
          stampTick(outcome, listInstant)
          return writeNote(note(outcome, { reason: String(helperSaid ?? old.outcome), ...seen }))
        }
        for (const m of Array.isArray(old.result.memos) ? old.result.memos : []) before.add(m.id)
      }
      const have = copiedOf(files).ids()
      const added = settledIds().filter(id => !before.has(id) && !prior.ids.has(id))
      baseline = new Set([...prior.ids, ...added])
      widened = { from: prior.scopes, left: added.filter(id => !have.has(id)).length }
      if (!o.dryRun) writeBaseline(files.baseline, baseline, [...prior.scopes, folder])
    }

    // choose
    const copied = copiedOf(files)
    const have = copied.ids()
    const elsewhere = copiedElsewhere(h, key)
    const retry = readJSON<Record<string, string>>(files.retry, {})
    const retryBefore = JSON.stringify(retry)
    const sinceMs = o.since ? localDayStart(o.since) : null
    const untilMs = o.previousUntil ? Date.parse(o.previousUntil) : null
    const settle: { at: number | null } = { at: null }
    const unsettled = () => {
      counts.unsettled++
      settle.at = Math.min(settle.at ?? Infinity, listInstant + SETTLE_MS)
    }
    const candidates: Memo[] = []
    for (const m of memos) {
      const started = m.started ? Date.parse(m.started) : NaN
      if (have.has(m.id) || elsewhere.has(m.id)) {
        counts.already++
        continue
      }
      const personal = isPersonal(m.title, marker)
      if (baseline.has(m.id) && !(sinceMs !== null && started >= sinceMs)) {
        if (personal) counts.personal++
        else if (untilMs === null || !(started < untilMs)) counts.before_intake++
        else leftToPrevious++
        continue
      }
      if (personal) {
        counts.personal++
        continue
      }
      if (m.file_state === "unsettled") {
        unsettled()
        continue
      }
      if (m.file_state !== "settled") {
        counts.absent++ // absent, and outside-store (Task 1's fourth state)
        continue
      }
      if (retry[m.id] && Date.parse(retry[m.id]) > now()) {
        counts.disagreed++
        continue
      }
      candidates.push(m)
    }
    at("chose")

    if (o.dryRun) {
      counts.copied = candidates.length
      counts.in_spool = inSpool(files)
      stampTick("ok", listInstant, settle.at)
      return writeNote(
        note("ok", { settle_at: settle.at === null ? null : iso(settle.at), ...seen, ...(widened ? { widened } : {}) })
      )
    }

    // export, check, spool, list
    let failed: string | null = null
    for (let i = 0; i < candidates.length && !failed; i += BATCH) {
      const batch = candidates.slice(i, i + BATCH)
      const byId = new Map(batch.map(m => [m.id, m]))
      const ej = `${job}-e${i / BATCH}`
      const exported = await launcher("export", ej, [
        ...helperFolderArgs(folder),
        ...batch.flatMap(m => ["--id", m.id]),
      ])
      at("exported")
      const exportDir = path.join(l.export, ej)
      if (exported.outcome !== "answered" || exported.result?.outcome !== "ok") {
        failed = String(exported.result?.outcome ?? exported.outcome)
        fs.rmSync(exportDir, { recursive: true, force: true })
        break
      }
      for (const r of exported.result.results ?? []) {
        const m = byId.get(r?.id)
        if (!m) continue
        if (r.state !== "exported") {
          if (r.state === "unsettled") unsettled()
          else counts.absent++
          continue
        }
        const file = path.join(exportDir, `${m.id}.${m.ext}`)
        const disagree = () => {
          counts.disagreed++
          retry[m.id] = iso(now() + RETRY_MS)
          fs.rmSync(file, { force: true })
        }
        if (!fs.existsSync(file) || sha256File(file) !== r.sha256) {
          disagree()
          continue
        }
        const length = afinfoLength(file)
        const expected = typeof m.duration === "number" ? m.duration : null
        if (length !== null && expected !== null && Math.abs(length - expected) > Math.max(2, expected * 0.01)) {
          disagree()
          continue
        }
        try {
          spoolOne(
            files,
            m,
            file,
            r.sha256,
            length === null || expected === null ? "unchecked" : "checked",
            now,
            at,
            copied
          )
        } catch (e) {
          // the spool cannot be written (its volume is full, say): the run stops here, said by the error's code;
          // a half-written item is removed by the next run's recovery, and its memo copied then
          if (!isFsError(e)) throw e
          failed = `spool ${errorLine(e)}`
          break
        }
        delete retry[m.id]
        counts.copied++
      }
      fs.rmSync(exportDir, { recursive: true, force: true })
    }
    for (const id of Object.keys(retry)) if (have.has(id)) delete retry[id]
    if (JSON.stringify(retry) !== retryBefore) writeWhole(files.retry, JSON.stringify(retry, null, 2) + "\n")
    counts.in_spool = inSpool(files)
    stampTick("ok", listInstant, settle.at)
    const settled = { settle_at: settle.at === null ? null : iso(settle.at), ...seen, ...(widened ? { widened } : {}) }
    return writeNote(
      failed
        ? note("failed", { reason: failed.startsWith("spool ") ? failed : `export ${failed}`, ...settled })
        : note("ok", settled)
    )
  } finally {
    lock.release()
  }
}

/** 9.3 step 6: the sidecar, then the audio, each whole; THEN the line; then the export file goes. */
function spoolOne(
  files: Files,
  m: Memo,
  exportFile: string,
  sha256: string,
  length: "checked" | "unchecked",
  now: () => number,
  at: (point: string) => void,
  copied: CopiedList
) {
  ensureDir(files.spool)
  const sidecar: Sidecar = {
    id: m.id,
    started: m.started,
    duration: m.duration,
    title: m.title,
    ext: m.ext,
    sha256,
    length,
    copied: iso(now()),
  }
  writeWhole(path.join(files.spool, `${m.id}.json`), JSON.stringify(sidecar, null, 2) + "\n")
  at("sidecar")
  const audio = path.join(files.spool, `${m.id}.${m.ext}`)
  writeWhole(audio, fs.readFileSync(exportFile))
  at("audio")
  at("before-append")
  copied.append(`${m.id}\t${m.started ? localDay(Date.parse(m.started)) : "0000-00-00"}\t${sha256}`)
  at("appended")
  fs.rmSync(exportFile, { force: true })
}

/** An error of the file system (it carries an errno code), as opposed to a fault of the package. */
const isFsError = (e: unknown) =>
  !!e &&
  typeof e === "object" &&
  typeof (e as { code?: unknown }).code === "string" &&
  /^E[A-Z0-9]+$/.test((e as { code: string }).code)

// ── the baseline file: its scopes, then its ids ───────────────────────────────────────────────────

/** The baseline's first line, `#scopes <JSON array>`: the settings it was taken under (`*` covers every folder). */
const SCOPES_LINE = "#scopes "

/** The ids and the scopes of a baseline; scopes null when the file records none; null when there is no file. */
export function readBaseline(file: string): { ids: Set<string>; scopes: string[] | null } | null {
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return null
  }
  let scopes: string[] | null = null
  const ids = new Set<string>()
  for (const line of text.split("\n")) {
    if (line.startsWith(SCOPES_LINE)) {
      try {
        const v = JSON.parse(line.slice(SCOPES_LINE.length))
        if (Array.isArray(v) && v.every(x => typeof x === "string")) scopes = v
      } catch {
        // an unreadable scope line is no scope: the folder read now is taken
      }
    } else if (line && !line.startsWith("#")) ids.add(line)
  }
  return { ids, scopes }
}

function writeBaseline(file: string, ids: Set<string>, scopes: string[]) {
  const unique = scopes.filter((s, i) => scopes.findIndex(t => sameFolder(s, t)) === i)
  writeWhole(file, `${SCOPES_LINE}${JSON.stringify(unique)}\n` + [...ids].map(id => `${id}\n`).join(""))
}

/** Whether a baseline taken under `scopes` already covers `folder`: `*` covers all; a name covers itself. */
const covers = (scopes: string[], folder: string) => scopes.some(s => isEveryFolder(s) || sameFolder(s, folder))

// ── the two together-removals' shared half, and the seed ──────────────────────────────────────────

/**
 * Take ids out of copied.tsv and their copies out of the spool, together, under the live lock: the list is
 * rewritten (fsync, rename) FIRST, then the copies go, so a kill between the two leaves a whole copy whose line is
 * gone, which the next run's recovery lists again. Returns how many lines were taken out.
 */
export function removeCopies(key: string, ids: string[], lock: Lock, at: (point: string) => void = () => {}): number {
  if (!lock || !lock.live()) throw new Error("removeCopies needs the Mac's lock, held and live")
  const files = workspaceFiles(key, lock.home)
  const set = new Set(ids)
  const removed = copiedOf(files).rewriteWithout(set)
  at("rewritten")
  for (const dir of [files.spool, files.held]) {
    let names: string[] = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const n of names) if (set.has(n.split(".")[0])) fs.rmSync(path.join(dir, n), { force: true })
  }
  return removed
}

/**
 * 13 step 3: 0.2.0's list (`<uuid>\t<day>\t<file name>`) into copied.tsv as ids and days, never its file names.
 * `skipped` counts the lines that are not blank and cannot be read that way (test-stage finding: they went uncounted);
 * the step prints the count, never a line.
 */
export function seedFromLegacy(key: string, file: string, h: string = homeOf()): { seeded: number; skipped: number } {
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return { seeded: 0, skipped: 0 }
  }
  const entries: [string, string][] = []
  let skipped = 0
  for (const line of text.split("\n")) {
    const m = /^([A-Za-z0-9-]{1,64})\t(\d{4}-\d{2}-\d{2})(?:\t|$)/.exec(line)
    if (m) entries.push([m[1], m[2]])
    else if (line.trim() !== "") skipped++
  }
  return { seeded: copiedOf(workspaceFiles(key, h)).seed(entries), skipped }
}
