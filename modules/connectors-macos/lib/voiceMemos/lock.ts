// One lock per Mac (spec 9.2): `mkdir C/state/lock`, then `owner.json` inside it written whole (pid, role, key,
// instant, a random token). The holder refreshes owner.json's modification time every 30 seconds from a timer of
// its own process, across the helper's whole run. A lock is stale only when its pid no longer runs or its
// heartbeat is older than 3 minutes — never by the holder's command line. A stale lock is renamed aside, removed,
// and taken with `mkdir` again: a racer that loses the mkdir sees a live lock. Release removes the lock only while
// owner.json still carries the releaser's token, so a holder whose lock was taken over never removes its successor's.
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { home as homeOf, layout } from "./paths.ts"

export const HEARTBEAT_MS = 30_000
export const STALE_MS = 180_000

export interface Lock {
  token: string
  role: string
  key: string
  home: string
  dir: string
  /** Whether owner.json still carries this holder's token. */
  live(): boolean
  /** Remove the lock when it is still this holder's; false (and nothing removed) when it is not. */
  release(): boolean
}

export interface AcquireOptions {
  waitMs?: number
  home?: string
  heartbeatMs?: number
  staleMs?: number
  pollMs?: number
}

interface Owner {
  pid: number
  role: string
  key: string
  instant: string
  token: string
}

const pidRuns = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}

function readOwner(dir: string): Owner | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "owner.json"), "utf8"))
  } catch {
    return null
  }
}

/** free, live, or stale (its pid is gone, or its heartbeat is older than staleMs). */
export function judge(dir: string, staleMs = STALE_MS, now = Date.now()): "free" | "live" | "stale" {
  let at: number
  const owner = readOwner(dir)
  try {
    at = fs.statSync(owner ? path.join(dir, "owner.json") : dir).mtimeMs
  } catch {
    return fs.existsSync(dir) ? "live" : "free"
  }
  // a lock folder without its owner yet is being written: live while it is young
  if (!owner) return now - at > staleMs ? "stale" : "live"
  if (!pidRuns(owner.pid)) return "stale"
  return now - at > staleMs ? "stale" : "live"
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

function tryTake(dir: string, role: string, key: string, h: string, heartbeatMs: number): Lock | null {
  try {
    fs.mkdirSync(dir, { mode: 0o700 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return null
    throw e
  }
  const token = crypto.randomBytes(16).toString("hex")
  const owner: Owner = { pid: process.pid, role, key, instant: new Date().toISOString(), token }
  const file = path.join(dir, "owner.json")
  writeWhole(file, JSON.stringify(owner) + "\n")
  const timer =
    heartbeatMs > 0
      ? setInterval(() => {
          try {
            if (readOwner(dir)?.token === token) {
              const t = new Date()
              fs.utimesSync(file, t, t)
            }
          } catch {
            // the lock is gone: release says so
          }
        }, heartbeatMs)
      : null
  timer?.unref()
  const live = () => readOwner(dir)?.token === token
  return {
    token,
    role,
    key,
    home: h,
    dir,
    live,
    release() {
      if (timer) clearInterval(timer)
      if (!live()) return false
      fs.rmSync(dir, { recursive: true, force: true })
      return true
    },
  }
}

/**
 * A stale lock taken over: under a short mutex of its own (`lock.takeover`, so two racers never both judge the same
 * stale lock and one of them moves the other's new lock aside), judged again, renamed aside, removed, and taken.
 * A mutex left by a racer that died inside this is older than 30 seconds and removed.
 */
function takeOver(state: string, lock: string, staleMs: number, take: () => Lock | null): Lock | null {
  const mutex = path.join(state, "lock.takeover")
  try {
    fs.mkdirSync(mutex, { mode: 0o700 })
  } catch {
    try {
      if (Date.now() - fs.statSync(mutex).mtimeMs > 30_000) fs.rmSync(mutex, { recursive: true, force: true })
    } catch {
      // gone already
    }
    return null
  }
  try {
    if (judge(lock, staleMs) === "stale") {
      const aside = path.join(state, `lock.stale.${Date.now()}.${crypto.randomBytes(4).toString("hex")}`)
      try {
        fs.renameSync(lock, aside)
        fs.rmSync(aside, { recursive: true, force: true })
      } catch {
        // already gone
      }
    }
    return take()
  } finally {
    fs.rmSync(mutex, { recursive: true, force: true })
  }
}

/**
 * The lock folder, when it is there and cannot be read (its mode changed, say): no holder can be judged, so waiting
 * for it is pointless, and it is said as itself rather than as another copy holding the lock (test-stage finding).
 * null when the folder is absent or readable.
 */
export function unreadableLock(h: string = homeOf()): string | null {
  const { lock } = layout(h)
  try {
    fs.readdirSync(lock)
    return null
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === "EACCES" || code === "EPERM" ? lock : null
  }
}

/** Take the Mac's lock for `role` and workspace `key`, waiting up to waitMs for a live one; null when it stays held. */
export async function acquire(role: string, key: string, options: AcquireOptions = {}): Promise<Lock | null> {
  const h = options.home ?? homeOf()
  const { state, lock } = layout(h)
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
  const staleMs = options.staleMs ?? STALE_MS
  const deadline = Date.now() + (options.waitMs ?? 0)
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  for (;;) {
    const taken = tryTake(lock, role, key, h, heartbeatMs)
    if (taken) return taken
    if (unreadableLock(h)) return null
    if (judge(lock, staleMs) === "stale") {
      const again = takeOver(state, lock, staleMs, () => tryTake(lock, role, key, h, heartbeatMs))
      if (again) return again
    }
    if (Date.now() >= deadline) return null
    await new Promise(resolve =>
      setTimeout(resolve, Math.min(options.pollMs ?? 1000, Math.max(1, deadline - Date.now())))
    )
  }
}
