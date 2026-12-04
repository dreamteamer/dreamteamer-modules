// `npx dt-voice-memos uninstall [--discard-spool] [--this-mac]` (spec 14): a person, in a terminal, typed word
// `UNINSTALL`. One Mac's helper serves every workspace on it, so there are two acts:
//
// - In a workspace: refuses while this workspace's spool holds copies (naming /process-new-meetings on this Mac), or,
//   with --discard-spool and a second word `DISCARD`, removes them; switches this workspace's agent off (releasing
//   intake when it is held here) and releases its folder claim; removes C/state/<key>/, C/spool/<key>/,
//   C/logs/<key>.log and its agent's plist. When no other workspace's state is left under C/state/, it goes on to the
//   Mac's parts: C whole (the helper and machine-id included) and, after the words of 13, the earlier helper, list and
//   note; it prints the Full Disk Access entries to remove and that the grant lasts until you remove it. When other
//   workspaces remain, it names them and says the helper stays for them.
// - With --this-mac: every workspace's parts and the Mac's at once; refuses while any workspace's spool holds copies,
//   naming each.
//
// It ends with the last step, `npm uninstall @dreamteamer/connectors-macos` then `dt compile`: no engine has a verb
// that removes a module (`dt help` of 0.50.0 and 0.56.0; test-stage finding). Nothing here prints a title.
import fs from "node:fs"
import readline from "node:readline"
import { spawnSync } from "node:child_process"
import { C, home as homeOf, layout, workspaceFiles, workspaceKey } from "./paths.ts"
import { acquire } from "./lock.ts"
import { agentLabel, agentPlistFile, autoOff, readAuto } from "./auto.ts"
import { findLegacy, forget, retire } from "./legacy.ts"
import { HELPER_ENTRY, LEGACY_ENTRY, stateKeys } from "./setup.ts"
import type { HardwareReader } from "./machine.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

export interface UninstallOptions {
  root: string
  home?: string
  env?: Env
  platform?: string
  tty?: { in: boolean; out: boolean }
  ask?: (prompt: string) => Promise<string | null>
  out?: Sink
  err?: Sink
  discardSpool?: boolean
  thisMac?: boolean
  uid?: number
  hardware?: HardwareReader
  /** how long it waits for the Mac's lock (120 s) */
  waitMs?: number
}

const PERSON =
  "this is a person's act: run it yourself, in a terminal of your own (a session never runs it); nothing was changed"

async function askLine(prompt: string): Promise<string | null> {
  process.stdout.write(prompt)
  const rl = readline.createInterface({ input: process.stdin, terminal: false })
  try {
    for await (const line of rl) return line
    return null
  } finally {
    rl.close()
  }
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

/** How many copies a workspace's spool holds (held ones included). */
export function spoolCopies(key: string, h: string): number {
  const files = workspaceFiles(key, h)
  let n = 0
  for (const dir of [files.spool, files.held]) {
    try {
      n += fs.readdirSync(dir).filter(f => f.endsWith(".json")).length
    } catch {
      // none
    }
  }
  return n
}

/** A workspace's name on this Mac: its package name from auto.json or its folder claim, else its key. */
export function workspaceLabel(key: string, h: string): string {
  const auto = readAuto(key, h)
  if (auto?.workspace) return auto.workspace
  const claims = readJSON<Record<string, { key?: unknown; name?: unknown }>>(layout(h).folders, {})
  for (const c of Object.values(claims)) if (c?.key === key && typeof c.name === "string") return c.name
  return `the workspace ${key}`
}

export async function uninstall(o: UninstallOptions): Promise<number> {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const err = o.err ?? process.stderr
  const say = (...lines: string[]) => out.write(lines.map(l => `${l}\n`).join(""))
  if ((o.platform ?? process.platform) !== "darwin") {
    err.write("uninstall: not a Mac; nothing of the Voice Memos connector is kept here\n")
    return 2
  }
  const tty = o.tty ?? { in: !!process.stdin.isTTY, out: !!process.stdout.isTTY }
  if (!tty.in || !tty.out) {
    err.write(`uninstall: no terminal on stdin and stdout: ${PERSON}\n`)
    return 1
  }
  const ask = o.ask ?? askLine
  const h = o.home ?? homeOf(env)
  const key = workspaceKey(o.root)
  const uid = o.uid ?? process.getuid?.() ?? 0
  const keys = o.thisMac ? [...new Set([...stateKeys(h), key])] : [key]

  // 1. copies waiting to be filed
  const waiting = keys.map(k => ({ k, n: spoolCopies(k, h) })).filter(w => w.n > 0)
  if (waiting.length > 0 && !o.discardSpool) {
    err.write(
      `uninstall: copies wait to be filed: ${waiting.map(w => `${w.n} in ${w.k === key ? "this workspace" : workspaceLabel(w.k, h)}`).join(", ")}; run /process-new-meetings on this Mac in ${waiting.length > 1 ? "each" : "that"} workspace first, or pass --discard-spool to remove them; nothing was changed\n`
    )
    return 3
  }

  const word = await ask(
    `Type UNINSTALL to remove ${o.thisMac ? "every workspace's Voice Memos parts and this Mac's" : "this workspace's Voice Memos parts"} from this Mac: `
  )
  if ((word ?? "").trim() !== "UNINSTALL") {
    err.write("uninstall: the word was not UNINSTALL; nothing was changed\n")
    return 1
  }
  if (waiting.length > 0) {
    const second = await ask(`Type DISCARD to remove ${waiting.reduce((a, w) => a + w.n, 0)} copies never filed: `)
    if ((second ?? "").trim() !== "DISCARD") {
      err.write("uninstall: the word was not DISCARD; nothing was changed\n")
      return 1
    }
  }

  // 2. this workspace's agent off (intake released when held here); every other one's agent out of launchd
  if (readAuto(key, h)?.on === true) {
    const sink = { write: () => true }
    await autoOff({ root: o.root, home: h, env, platform: "darwin", out: sink, err: sink, uid, hardware: o.hardware })
  }
  const lock = await acquire("manual", key, { waitMs: o.waitMs ?? 120_000, home: h })
  if (!lock) {
    err.write("uninstall: another copy holds this Mac's lock; nothing more was removed. Run it again.\n")
    return 1
  }
  try {
    // an agent left behind (its plist still there): out of launchd, and its plist removed
    for (const k of keys) {
      const plist = agentPlistFile(k, h)
      if (!fs.existsSync(plist)) continue
      spawnSync("launchctl", ["bootout", `gui/${uid}/${agentLabel(k)}`], {
        stdio: "ignore",
        env: env as NodeJS.ProcessEnv,
        timeout: 30_000,
      })
      fs.rmSync(plist, { force: true })
    }
    // the folder claims
    const claims = readJSON<Record<string, { key?: unknown }>>(layout(h).folders, {})
    const kept = Object.fromEntries(Object.entries(claims).filter(([, c]) => !keys.includes(String(c?.key))))
    if (Object.keys(kept).length !== Object.keys(claims).length && fs.existsSync(layout(h).folders))
      fs.writeFileSync(layout(h).folders, JSON.stringify(kept, null, 2) + "\n", { mode: 0o600 })
    // 3. the workspace's parts
    for (const k of keys) {
      const files = workspaceFiles(k, h)
      for (const p of [files.dir, files.spool, files.log]) fs.rmSync(p, { recursive: true, force: true })
    }
  } finally {
    lock.release()
  }
  say(`removed ${o.thisMac ? `${keys.length} workspaces'` : "this workspace's"} Voice Memos parts on this Mac.`)

  // 4. the Mac's parts, once no workspace is left
  const others = stateKeys(h).filter(k => !keys.includes(k))
  if (others.length > 0) {
    say(
      `other workspaces on this Mac still use the connector (${others.map(k => workspaceLabel(k, h)).join(", ")}): the helper and its grant stay for them.`
    )
  } else {
    const hadHelper = fs.existsSync(layout(h).helper)
    fs.rmSync(C(h), { recursive: true, force: true })
    const legacy = findLegacy({ env, root: o.root, home: h })
    if (legacy.helpers.length > 0) {
      const w = await ask(`Type RETIRE to delete the earlier helper (${legacy.helpers.length}) too: `)
      if ((w ?? "").trim() === "RETIRE") for (const f of legacy.helpers) retire(f.path)
      else say("the word was not RETIRE; the earlier helper is left as it was.")
    }
    if (legacy.lists.length > 0 || legacy.note) {
      const w = await ask("Type FORGET to delete 0.2.0's list and Release 1's note: ")
      if ((w ?? "").trim() === "FORGET") forget(legacy)
      else say("the word was not FORGET; the old list and note are left as they were.")
    }
    const entries = [...(hadHelper ? [HELPER_ENTRY] : []), ...(legacy.helpers.length > 0 ? [LEGACY_ENTRY] : [])]
    say(
      `nothing of the connector is left under your home on this Mac.${entries.length ? ` Remove the Full Disk Access ${entries.length > 1 ? "entries" : "entry"} ${entries.join(" and ")} in System Settings → Privacy & Security → Full Disk Access: the grant lasts until you remove it.` : ""}`
    )
  }
  // 5. the last step
  say(
    "the last step, in the workspace: npm uninstall @dreamteamer/connectors-macos, then dt compile (the engine has no verb that removes a module)"
  )
  return 0
}
