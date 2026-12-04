// Every path of the package, derived from ONE home (spec 9.1): `home()` reads HOME, as Release 1's tool did, and
// C, the store, the workspace key's folders, the 0.x defaults and ~/Library/LaunchAgents all come from it. The
// helper takes its home from the user database instead (7.2), so `homeMismatch()` says when the two differ:
// `setup` and `auto on` refuse then, because node and the helper would work in two different folders.
//
// This file names files; it opens none.
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

type Env = Record<string, string | undefined>

/** The home every path derives from: HOME, required. */
export function home(env: Env = process.env): string {
  const h = env.HOME
  if (!h || !path.isAbsolute(h))
    throw new Error("HOME is not set to an absolute folder: no path of the package can be derived")
  return h
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

/** HOME's realpath and the user database's home, when they differ; null when they are the same folder. */
export function homeMismatch(
  env: Env = process.env,
  userHome: () => string = () => os.userInfo().homedir
): { home: string; user: string } | null {
  const h = home(env)
  const user = userHome()
  return real(h) === real(user) ? null : { home: h, user }
}

/** The package's own folder (C): the helper, its outputs, the engine's state, the spools, the agent's code, the logs. */
export const C = (h: string = home()) => path.join(h, "Library", "Application Support", "dreamteamer-connectors-macos")
/** The Voice Memos store, which only the helper reads. */
export const storeFolder = (h: string = home()) =>
  path.join(h, "Library", "Group Containers", "group.com.apple.VoiceMemos.shared", "Recordings")
/** Where the agent's plist goes (12.1). */
export const launchAgents = (h: string = home()) => path.join(h, "Library", "LaunchAgents")

/** The first 12 hex digits of the sha256 of the workspace root's realpath. */
export function workspaceKey(root: string): string {
  return crypto.createHash("sha256").update(real(root)).digest("hex").slice(0, 12)
}

/** The Mac's paths under C. */
export function layout(h: string = home()) {
  const c = C(h)
  const state = path.join(c, "state")
  return {
    c,
    run: path.join(c, "run"),
    tmp: path.join(c, "tmp"),
    export: path.join(c, "export"),
    state,
    lock: path.join(state, "lock"),
    machineId: path.join(state, "machine-id"),
    folders: path.join(state, "folders.json"),
    helperDir: path.join(c, "helper"),
    helper: path.join(c, "helper", "dt-voice-memos-helper"),
    app: path.join(c, "app"),
    logs: path.join(c, "logs"),
    spool: path.join(c, "spool"),
  }
}

/** One workspace's paths on this Mac, under C/state/<key>/ and C/spool/<key>/. */
export function workspaceFiles(key: string, h: string = home()) {
  if (!/^[0-9a-f]{12}$/.test(key)) throw new Error(`not a workspace key: ${JSON.stringify(key)}`)
  const l = layout(h)
  const dir = path.join(l.state, key)
  const spool = path.join(l.spool, key)
  return {
    dir,
    copied: path.join(dir, "copied.tsv"),
    baseline: path.join(dir, "baseline"),
    retry: path.join(dir, "retry.json"),
    /** ids whose copy disagreed at filing, with that copy's sha256: a second disagreement with the same bytes is held */
    disagreed: path.join(dir, "disagreed.json"),
    lastRun: path.join(dir, "last-run.json"),
    tick: path.join(dir, "tick.json"),
    intakeSeen: path.join(dir, "intake-seen.json"),
    auto: path.join(dir, "auto.json"),
    spool,
    held: path.join(spool, "held"),
    log: path.join(l.logs, `${key}.log`),
  }
}

/** Where 0.1.x and 0.2.0 kept their helper, list and note by default (section 13); the settings override the first two. */
export const LEGACY = {
  helperDir: (h: string = home()) =>
    path.join(h, "Library", "Application Support", "dreamteamer", "voice-memos-helper"),
  helper: (h: string = home()) =>
    path.join(h, "Library", "Application Support", "dreamteamer", "voice-memos-helper", "voice-memos-helper"),
  list: (h: string = home()) => path.join(h, ".local", "state", "dreamteamer", "voice-memos-copied.tsv"),
  note: (h: string = home()) => path.join(h, ".local", "state", "dreamteamer", "voice-memos-last-run.json"),
}
