// Files and locks: reading an inbox, archiving a recording with its copy proved, and one run at a time.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { AUDIO, type AudioFile } from "../lib/import.ts"

/** A file changed this recently may still be arriving. */
export const SETTLE_MS = 60_000

/** Every audio file under a folder, at any depth; dotfiles and `trash/` are skipped. */
export function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".") || (e.isDirectory() && e.name === "trash")) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (AUDIO.has(path.extname(e.name).toLowerCase())) out.push(p)
  }
  return out
}

/** sha256 of a file, read in pieces so a long recording is never held whole. */
export function sha256(file: string): string {
  const h = createHash("sha256")
  const fd = fs.openSync(file, "r")
  try {
    const buf = Buffer.allocUnsafe(1 << 20)
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n))
  } finally {
    fs.closeSync(fd)
  }
  return h.digest("hex")
}

/** How long a recording runs, in seconds. null when ffprobe read no length; undefined when there is no ffprobe. */
export function secondsOf(file: string): number | null | undefined {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {
    encoding: "utf8",
  })
  if (r.error) return undefined
  const s = Number(String(r.stdout).trim())
  return r.status === 0 && Number.isFinite(s) && s > 0 ? s : null
}

/** A file's size and change time, to the fraction the disk keeps. */
export const markOf = (stat: fs.Stats) => `${stat.size}:${stat.mtimeMs}`

/** An inbox file as the plan needs it. A file whose bytes a Note holds skips the slow length read. */
export function readAudio(file: string, now: number, held: (sha: string) => boolean): AudioFile {
  const stat = fs.statSync(file)
  const sha = sha256(file)
  // with no ffprobe a length is unknown, not unreadable: 0 is a file nobody measured
  const seconds = held(sha) ? 0 : secondsOf(file)
  return {
    path: file,
    sha,
    mtime: stat.mtime,
    mark: markOf(stat),
    seconds: seconds === undefined ? 0 : seconds,
    // the time its content last changed, not the time it was moved here: a memo a connector just handed over is whole.
    // A file dated later than now, beyond a clock's drift, is not taken for one that is always arriving
    fresh: Math.abs(now - stat.mtimeMs) < SETTLE_MS,
  }
}

/** Put a copy at `dest` and prove it by its hash. A copy a dead run left there, with the same bytes, is taken as it is;
 *  other bytes are never written over. */
export function archive(src: string, dest: string, sha: string): string | null {
  if (fs.existsSync(dest)) return sha256(dest) === sha ? null : "another file is archived under its name"
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const part = `${dest}.part`
  try {
    fs.copyFileSync(src, part)
    if (sha256(part) !== sha) return "it changed while it was copied"
    fs.renameSync(part, dest)
    return null
  } catch (e) {
    return `it could not be copied (${(e as NodeJS.ErrnoException).code ?? "error"})`
  } finally {
    fs.rmSync(part, { force: true })
  }
}

/** Move a filed original to its inbox root's `trash/`, under a free name; nothing is ever deleted there. */
export function toTrash(src: string, root: string): void {
  const dir = path.join(root, "trash")
  fs.mkdirSync(dir, { recursive: true })
  const { name, ext } = path.parse(src)
  let dest = path.join(dir, name + ext)
  for (let n = 2; fs.existsSync(dest); n++) dest = path.join(dir, `${name} (${n})${ext}`)
  fs.renameSync(src, dest)
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}
/** A lock from another machine (an inbox is often a synced folder) is held for this long, since its process cannot be
 *  asked. */
const FOREIGN_MS = 6 * 3_600_000

/** Take a lock file, or null while another run holds it. A lock whose process is gone is taken over. */
export function lock(file: string): (() => void) | null {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const mine = JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() })
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, mine, { flag: "wx" })
      return () => {
        try {
          if (fs.readFileSync(file, "utf8") === mine) fs.rmSync(file, { force: true })
        } catch {
          /* gone already */
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    }
    let held: { pid?: number; host?: string; at?: number } = {}
    try {
      held = JSON.parse(fs.readFileSync(file, "utf8"))
    } catch {
      /* half written or unreadable: judged by its age */
      held = { host: "?", at: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs }
    }
    if (held.host === os.hostname() ? alive(Number(held.pid)) : Date.now() - Number(held.at ?? 0) < FOREIGN_MS)
      return null
    fs.rmSync(file, { force: true })
  }
  return null
}

/** Where a workspace's own lock stands: beside the temporary files of this account, named by the workspace. */
export const workspaceLock = (root: string) =>
  path.join(
    os.tmpdir(),
    `dt-notes-${createHash("sha256").update(fs.realpathSync(root)).digest("hex").slice(0, 16)}.lock`
  )
