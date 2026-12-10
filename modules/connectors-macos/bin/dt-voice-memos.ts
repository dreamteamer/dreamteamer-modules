#!/usr/bin/env node
// `npx dt-voice-memos` (cr-modules-020, spec 8, 12, 13, 14): the package's one command, in node. It replaces Release
// 1's bash tool, which built a helper on the Mac; this one builds nothing and never starts a compiler or a signer.
//
//   (none) | copy [--dry-run] [--since <date>]   the step (bin/voice-memos-step.ts): copy, then file the spool
//   setup [--retire-now]                         place the shipped helper, say the grant, the folder, what 0.2.0 left
//   auto on [--take-over] [--name <text>]        a person's act, typed word (lib/voiceMemos/auto.ts)
//   auto off | auto status
//   harden                                       a report: the placed helper's path, sha256, flags, equal to the lock
//   recopy                                       anyone: held copies and their lines out, so the next run copies again
//   spool discard                                a person, typed word DISCARD: this workspace's spool and its lines out
//   folder release                               a person: this workspace's folder claim on this Mac freed
//   uninstall [--discard-spool] [--this-mac]     a person, typed word UNINSTALL (lib/voiceMemos/uninstall.ts)
//   tick --workspace-key <key>                   the agent's entry, undocumented (bin/voice-memos-tick.ts)
//
// `setup --replace-helper` and `harden --resign` answer that they are not in 0.4.0. No verb prints a memo's title.
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import crypto from "node:crypto"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { findWorkspace } from "../lib/findWorkspace.ts"
import { main as stepMain } from "./voice-memos-step.ts"
import { tickMain } from "./voice-memos-tick.ts"
import { autoMain } from "../lib/voiceMemos/auto.ts"
import { setup } from "../lib/voiceMemos/setup.ts"
import { uninstall } from "../lib/voiceMemos/uninstall.ts"
import { pinnedSha256, removeCopies } from "../lib/voiceMemos/engine.ts"
import { acquire } from "../lib/voiceMemos/lock.ts"
import { home as homeOf, layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"
import type { Launcher } from "../lib/voiceMemos/launcher.ts"
import type { HardwareReader } from "../lib/voiceMemos/machine.ts"
import { errorLine } from "../lib/voiceMemos/errors.ts"
import { NoEngine } from "../lib/voiceMemos/layers.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

export interface RunOptions {
  env?: Env
  platform?: string
  home?: string
  cwd?: string
  out?: Sink
  err?: Sink
  tty?: { in: boolean; out: boolean }
  ask?: (prompt: string) => Promise<string | null>
  userHome?: () => string
  launcher?: Launcher
  pinned?: string | null
  hardware?: HardwareReader
  model?: () => string
  node?: string
  uid?: number
  now?: () => number
  version?: string
  /** the package's assembled helper, for setup (helper/dt-voice-memos-helper of this package by default) */
  shipped?: string
  /** how long a verb waits for the Mac's lock */
  waitMs?: number
}

export const USAGE = [
  "usage: npx dt-voice-memos [copy] [--dry-run] [--since <YYYY-MM-DD>]",
  "       npx dt-voice-memos setup [--retire-now]",
  "       npx dt-voice-memos auto on [--take-over] [--name <text>] | auto off | auto status",
  "       npx dt-voice-memos harden",
  "       npx dt-voice-memos recopy",
  "       npx dt-voice-memos spool discard",
  "       npx dt-voice-memos folder release",
  "       npx dt-voice-memos uninstall [--discard-spool] [--this-mac]",
].join("\n")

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

/** The ids of a spool folder's items (sidecars and audio alike), without `held/`. */
function idsIn(dir: string): string[] {
  try {
    return [
      ...new Set(
        fs
          .readdirSync(dir)
          .map(n => /^([A-Za-z0-9-]{1,64})\.(json|m4a|qta)$/.exec(n)?.[1])
          .filter((id): id is string => !!id)
      ),
    ]
  } catch {
    return []
  }
}

/** `harden`, a report (13): what is placed, its sha256 and flags, and whether it equals the lock. Changes nothing. */
function harden(h: string, pinned: string | null, out: Sink): number {
  const file = layout(h).helper
  const say = (l: string) => out.write(`${l}\n`)
  say(`helper: ${file}`)
  let st: fs.Stats
  try {
    st = fs.lstatSync(file)
  } catch {
    say("no helper is placed here: npx dt-voice-memos setup places it")
    return 0
  }
  if (!st.isFile()) {
    say("what is at the helper's path is not a file; every run refuses it")
    return 1
  }
  const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
  // codesign only displays here (`-d`): nothing is signed
  const cs = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", file], { encoding: "utf8" })
  const flags = /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/im.exec(`${cs.stderr}\n${cs.stdout}`)?.[1] ?? "none"
  say(`sha256 ${sha}`)
  say(`flags: ${flags}`)
  if (pinned && sha === pinned) {
    say("it equals the helper this package pins")
    return 0
  }
  say(
    `it is not the helper this package pins (sha256 ${pinned ?? "unknown"}), so every run refuses it; a person removes that file and its Full Disk Access entry, then runs npx dt-voice-memos setup`
  )
  return 1
}

export async function run(argv: string[], o: RunOptions = {}): Promise<number> {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const err = o.err ?? process.stderr
  const platform = o.platform ?? process.platform
  const cwd = o.cwd ?? process.cwd()
  const [verb, ...rest] = argv
  const tty = o.tty ?? { in: !!process.stdin.isTTY, out: !!process.stdout.isTTY }
  const ask = o.ask ?? askLine
  const workspace = () => env.DT_WORKSPACE || findWorkspace(cwd)
  const needWorkspace = (what: string) => {
    const root = workspace()
    if (!root) err.write(`${what}: run it inside a workspace (a folder with package.json and package-lock.json)\n`)
    return root
  }
  const notMac = (what: string) => {
    if (platform === "darwin") return false
    err.write(`${what}: not a Mac: Apple Voice Memos are copied on macOS only; nothing was changed\n`)
    return true
  }
  const pinned = () => (o.pinned === undefined ? pinnedSha256() : o.pinned)

  if (verb === undefined || verb === "copy" || verb.startsWith("--")) {
    if (verb === "--help" || verb === "-h") {
      out.write(`${USAGE}\n`)
      return 0
    }
    return stepMain({
      argv: verb === "copy" ? rest : argv,
      platform,
      env,
      home: o.home,
      cwd,
      out,
      err,
      launcher: o.launcher,
      pinned: o.pinned,
      hardware: o.hardware,
      now: o.now,
      waitMs: o.waitMs,
    })
  }

  switch (verb) {
    case "help":
      out.write(`${USAGE}\n`)
      return 0

    case "setup": {
      let retireNow = false
      for (const a of rest) {
        if (a === "--retire-now") retireNow = true
        else if (a === "--replace-helper") {
          err.write(
            "setup --replace-helper is not in 0.4.0: there is one helper version, and a placed helper is never replaced; nothing was changed\n"
          )
          return 2
        } else {
          err.write(`setup: unknown argument: ${a}\n`)
          return 2
        }
      }
      const root = needWorkspace("setup")
      if (!root) return 2
      return setup({
        root,
        home: o.home,
        env,
        platform,
        tty,
        ask,
        out,
        err,
        userHome: o.userHome,
        pinned: o.pinned,
        shipped: o.shipped,
        retireNow,
      })
    }

    case "auto": {
      const root = needWorkspace("auto")
      if (!root) return 2
      return autoMain(rest, {
        root,
        home: o.home,
        env,
        platform,
        tty,
        ask,
        out,
        err,
        launcher: o.launcher,
        pinned: o.pinned,
        hardware: o.hardware,
        model: o.model,
        node: o.node,
        userHome: o.userHome,
        uid: o.uid,
        now: o.now,
        version: o.version,
      })
    }

    case "harden": {
      if (rest[0] === "--resign") {
        err.write(
          "harden --resign is gone in 0.4.0: the helper ships signed with the hardened runtime, and signing it again would change its sha256 and void its grant. npx dt-voice-memos setup places the package's helper; nothing was changed\n"
        )
        return 2
      }
      if (rest.length > 0) {
        err.write(`harden: unknown argument: ${rest[0]}\n`)
        return 2
      }
      if (notMac("harden")) return 2
      return harden(o.home ?? homeOf(env), pinned(), out)
    }

    case "recopy":
    case "spool": {
      const discard = verb === "spool"
      if (discard && rest[0] !== "discard") {
        err.write("usage: npx dt-voice-memos spool discard\n")
        return 2
      }
      const extra = discard ? rest.slice(1) : rest
      if (extra.length > 0) {
        err.write(`${verb}: unknown argument: ${extra[0]}\n`)
        return 2
      }
      const what = discard ? "spool discard" : "recopy"
      if (notMac(what)) return 2
      const root = needWorkspace(what)
      if (!root) return 2
      const h = o.home ?? homeOf(env)
      const key = workspaceKey(root)
      const files = workspaceFiles(key, h)
      const ids = discard ? [...new Set([...idsIn(files.spool), ...idsIn(files.held)])] : idsIn(files.held)
      if (ids.length === 0) {
        out.write(discard ? "the spool is empty; nothing to discard\n" : "no copy is held; nothing to copy again\n")
        return 0
      }
      if (discard) {
        if (!tty.in || !tty.out) {
          err.write(`spool discard: no terminal on stdin and stdout: ${PERSON}\n`)
          return 1
        }
        const word = await ask(`Type DISCARD to remove ${ids.length} copies never filed, and their lines: `)
        if ((word ?? "").trim() !== "DISCARD") {
          err.write("spool discard: the word was not DISCARD; nothing was changed\n")
          return 1
        }
      }
      const lock = await acquire("manual", key, { waitMs: o.waitMs ?? 120_000, home: h })
      if (!lock) {
        err.write(`${what}: another copy holds this Mac's lock; nothing was changed. Run it again.\n`)
        return 1
      }
      try {
        removeCopies(key, ids, lock)
      } finally {
        lock.release()
      }
      out.write(
        discard
          ? `${ids.length} copies discarded, with their lines: a run copies them again only where this workspace's intake is held\n`
          : `${ids.length} held copies removed, with their lines: the next run copies them again\n`
      )
      return 0
    }

    case "folder": {
      if (rest[0] !== "release" || rest.length > 1) {
        err.write("usage: npx dt-voice-memos folder release\n")
        return 2
      }
      if (notMac("folder release")) return 2
      const root = needWorkspace("folder release")
      if (!root) return 2
      if (!tty.in || !tty.out) {
        err.write(`folder release: no terminal on stdin and stdout: ${PERSON}\n`)
        return 1
      }
      const h = o.home ?? homeOf(env)
      const key = workspaceKey(root)
      const lock = await acquire("manual", key, { waitMs: o.waitMs ?? 120_000, home: h })
      if (!lock) {
        err.write("folder release: another copy holds this Mac's lock; nothing was changed. Run it again.\n")
        return 1
      }
      let freed = 0
      try {
        const file = layout(h).folders
        const claims = readJSON<Record<string, { key?: unknown }>>(file, {})
        const kept = Object.fromEntries(Object.entries(claims).filter(([, c]) => c?.key !== key))
        freed = Object.keys(claims).length - Object.keys(kept).length
        if (freed > 0) fs.writeFileSync(file, JSON.stringify(kept, null, 2) + "\n", { mode: 0o600 })
      } finally {
        lock.release()
      }
      out.write(
        freed > 0
          ? "this workspace's folder claim on this Mac is released: another workspace may read that folder now; this workspace's next run claims its folder again\n"
          : "this workspace holds no folder on this Mac; nothing was changed\n"
      )
      return 0
    }

    case "uninstall": {
      let discardSpool = false
      let thisMac = false
      for (const a of rest) {
        if (a === "--discard-spool") discardSpool = true
        else if (a === "--this-mac") thisMac = true
        else {
          err.write(`uninstall: unknown argument: ${a}\n`)
          return 2
        }
      }
      const root = needWorkspace("uninstall")
      if (!root) return 2
      return uninstall({
        root,
        home: o.home,
        env,
        platform,
        tty,
        ask,
        out,
        err,
        discardSpool,
        thisMac,
        uid: o.uid,
        hardware: o.hardware,
        waitMs: o.waitMs,
      })
    }

    case "tick":
      return tickMain(rest, { out, err })

    default:
      err.write(`dt-voice-memos: unknown argument: ${verb}\n${USAGE}\n`)
      return 2
  }
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2)).then(
    code => process.exit(code),
    e => {
      // no engine to read the settings through (cr-dt-012 h10): one line saying how to install it, and nothing copied
      if (e instanceof NoEngine) {
        process.stderr.write(`voice memos: ${e.message.split("\n")[0]}; nothing was copied\n`)
        process.exit(2)
      }
      process.stderr.write(`dt-voice-memos: ${errorLine(e)}\n`)
      process.exit(1)
    }
  )
}
