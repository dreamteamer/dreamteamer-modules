// `npx dt-voice-memos setup` (spec 8, 13; amendment A's 23.1 and 23.4): a person, in a terminal of their own.
//
// 1. Places the package's helper at C/helper/dt-voice-memos-helper ONLY when nothing is there: copied to a `.part`
//    beside it, its sha256 checked against the lock, put in place with a hard link that fails if a file is there.
//    A helper already there that equals the lock is never touched; one that differs is refused, and 0.3.0 has no
//    verb that replaces it. No compiler, no signer, no child process: the binary ships built.
// 2. Prints its path, its full sha256, the sentence to compare it with the README at the release tag, what the grant
//    exposes, and the grant steps.
// 3. Prints the folder the setting chooses (`Meetings (default)`, a name, or `every folder`), a folder named `*` as
//    a count, and the mismatch line when the agent reads another folder.
// 4. Finds what 0.1.x and 0.2.0 left (lib/voiceMemos/legacy.ts), names each with the setting that pointed there,
//    says the order (grant the new helper, read with it, then retire the old), warns that every workspace on this Mac
//    must be on 0.3.0 first, and asks `RETIRE` only after the new helper has read the store here (or with
//    `--retire-now`); `FORGET` for the old list and note only once this workspace has taken their ids in. On a Mac
//    with an earlier helper and no VOICE_MEMOS_FOLDER it says 0.3.0 reads Meetings, and how to keep every folder.
// 5. Says the next steps. It never switches automatic intake on, and never edits .env.
//
// Refuses off a Mac and when HOME is not the account's home (9.1). A typed word is read only from a terminal.
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"
import { home as homeOf, homeMismatch, layout, workspaceFiles, workspaceKey } from "./paths.ts"
import { pinnedSha256, placedHelper } from "./engine.ts"
import {
  describeSetting,
  folderMismatch,
  folderSetting,
  chosenFolder,
  FOLDER_SETTING,
  EVERY_FOLDER,
  STAR_FOLDER_LINE,
} from "./folder.ts"
import { findLegacy, forget, named, retire } from "./legacy.ts"
import { markerMismatch, markerOrNull } from "./personal.ts"

type Env = Record<string, string | undefined>
interface Sink {
  write(chunk: string | Uint8Array): unknown
}

export const HELPER_ENTRY = "dt-voice-memos-helper"
export const LEGACY_ENTRY = "voice-memos-helper"

/** What the grant exposes (spec 8.1 with 23.3), as the README says it before the grant step. */
export const GRANT_EXPOSES =
  "what any program running as you can get through the helper: the titles, dates and lengths of every live memo in Voice Memos, and a copy of any of them, memos whose title starts with your personal marker included, whatever VOICE_MEMOS_FOLDER says. The setting chooses what this package copies; it is not a wall between your programs."

export interface SetupOptions {
  /** the workspace root */
  root: string
  home?: string
  env?: Env
  platform?: string
  /** whether stdin and stdout are a terminal; process.stdin/stdout by default */
  tty?: { in: boolean; out: boolean }
  /** asks a typed word; reads a line from stdin by default */
  ask?: (prompt: string) => Promise<string | null>
  out?: Sink
  err?: Sink
  /** the user database's home (os.userInfo().homedir) */
  userHome?: () => string
  /** the helper's pinned sha256 (helper.lock.json by default) */
  pinned?: string | null
  /** the package's assembled helper (helper/dt-voice-memos-helper of this package by default) */
  shipped?: string
  /** ask RETIRE before the new helper has read the store here */
  retireNow?: boolean
}

const sha256File = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")

function readJSON<T>(file: string, fallback: T): T {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8"))
    return o && typeof o === "object" ? o : fallback
  } catch {
    return fallback
  }
}

/** The package's assembled helper: helper/dt-voice-memos-helper up from this file (lib/ or dist/lib/). */
export function shippedHelper(): string | null {
  let d = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 5; i++) {
    const f = path.join(d, "helper", HELPER_ENTRY)
    if (fs.existsSync(path.join(d, "helper", "helper.lock.json"))) return fs.existsSync(f) ? f : null
    d = path.dirname(d)
  }
  return null
}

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

/** Every workspace's state folder under C/state, by key. */
export function stateKeys(h: string): string[] {
  try {
    return fs
      .readdirSync(layout(h).state)
      .filter(n => /^[0-9a-f]{12}$/.test(n))
      .sort()
  } catch {
    return []
  }
}

/** Whether the helper placed here has read the store: an `ok` run of any workspace on this Mac. */
export function newHelperRead(h: string): boolean {
  return stateKeys(h).some(k => readJSON<{ outcome?: unknown }>(workspaceFiles(k, h).lastRun, {}).outcome === "ok")
}

export type Placed = "placed" | "there" | "differs" | "unbuilt" | "off-pin"

/** 8: put the shipped helper at C/helper only when nothing is there; never touch one that is. */
export function placeHelper(h: string, pinned: string | null, shipped: string | null): Placed {
  const state = placedHelper(h, pinned)
  if (state === "ok") return "there"
  if (state === "differs") return "differs"
  if (!shipped || !fs.existsSync(shipped)) return "unbuilt"
  if (!pinned || sha256File(shipped) !== pinned) return "off-pin"
  const l = layout(h)
  fs.mkdirSync(l.c, { recursive: true, mode: 0o700 })
  fs.mkdirSync(l.helperDir, { recursive: true, mode: 0o700 })
  fs.chmodSync(l.c, 0o700)
  fs.chmodSync(l.helperDir, 0o700)
  const part = `${l.helper}.part`
  fs.rmSync(part, { force: true })
  fs.copyFileSync(shipped, part)
  fs.chmodSync(part, 0o755)
  try {
    if (sha256File(part) !== pinned) return "off-pin"
    try {
      fs.linkSync(part, l.helper)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return placedHelper(h, pinned) === "ok" ? "there" : "differs"
      throw e
    }
    return "placed"
  } finally {
    fs.rmSync(part, { force: true })
  }
}

export async function setup(o: SetupOptions): Promise<number> {
  const env = o.env ?? process.env
  const out = o.out ?? process.stdout
  const err = o.err ?? process.stderr
  const platform = o.platform ?? process.platform
  const say = (...lines: string[]) => out.write(lines.map(l => `${l}\n`).join(""))
  if (platform !== "darwin") {
    err.write("setup: not a Mac: Apple Voice Memos are copied on macOS only; nothing was changed\n")
    return 2
  }
  const h = o.home ?? homeOf(env)
  const mismatch = homeMismatch(env, o.userHome)
  if (mismatch) {
    err.write(
      `setup: HOME (${mismatch.home}) is not your account's home (${mismatch.user}), so this command and the helper would work in two different folders; run it with HOME set to ${mismatch.user}; nothing was changed\n`
    )
    return 2
  }
  const tty = o.tty ?? { in: !!process.stdin.isTTY, out: !!process.stdout.isTTY }
  const ask = o.ask ?? askLine
  const pinned = o.pinned === undefined ? pinnedSha256() : o.pinned
  const root = o.root
  const key = workspaceKey(root)
  const files = workspaceFiles(key, h)
  let code = 0

  // 1–2. the helper
  const helper = layout(h).helper
  const placed = placeHelper(h, pinned, o.shipped ?? shippedHelper())
  switch (placed) {
    case "placed":
    case "there":
      say(
        placed === "placed"
          ? `the Voice Memos helper is placed: ${helper}`
          : `the Voice Memos helper is placed already, and left as it is: ${helper}`,
        `sha256 ${pinned}`,
        "compare it with the sha256 in the package's README at its release tag before you switch the entry on.",
        `${GRANT_EXPOSES}`,
        "the grant, once: System Settings → Privacy & Security → Full Disk Access → +, press ⌘⇧G, paste the path above, open it, and switch its entry on. Grant it to that one file and to nothing else."
      )
      break
    case "differs":
      say(
        `the file at ${helper} is not the helper this package pins (sha256 ${pinned}), so every run refuses it; 0.3.0 does not replace a placed helper. A person removes that file and its Full Disk Access entry, then runs setup again.`
      )
      code = 4
      break
    case "unbuilt":
      err.write("setup: the package's helper is not built here (helper/dt-voice-memos-helper): npm run build\n")
      return 4
    case "off-pin":
      err.write(
        "setup: the package's helper is not the one its lock pins; nothing was placed. Reinstall the package.\n"
      )
      return 4
  }

  // 3. the folder
  const setting = folderSetting({ env, root })
  const auto = readJSON<{ on?: unknown; folder?: unknown; marker?: unknown }>(files.auto, {})
  const last = readJSON<{ star_folder?: unknown }>(files.lastRun, {})
  say(`folder: ${describeSetting(setting)}`)
  if (last.star_folder === true) say(STAR_FOLDER_LINE)
  const differ =
    auto.on === true && typeof auto.folder === "string"
      ? folderMismatch(auto.folder, chosenFolder({ env, root }))
      : null
  if (differ) say(differ)
  const markerDiffers = auto.on === true ? markerMismatch(auto.marker, markerOrNull(env, root)) : null
  if (markerDiffers) say(markerDiffers)

  // 4. what 0.1.x and 0.2.0 left
  const legacy = findLegacy({ env, root, home: h })
  for (const f of legacy.links)
    say(
      `${f.path} is a link${f.real ? ` (to ${f.real})` : ""}, found at ${f.from}: it is not an earlier helper's file and is left as it is (RETIRE never follows or deletes a link); remove it yourself if you made it.`
    )
  if (legacy.helpers.length > 0) {
    for (const f of legacy.helpers)
      say(
        `an earlier helper (0.1.x or 0.2.0) is at ${named(f)}, found at ${f.from}: it is no longer used (it takes paths and reads every folder). Remove its Full Disk Access entry, ${LEGACY_ENTRY}, in System Settings.`
      )
    if (setting === null)
      say(
        `0.2.0 read every Voice Memos folder when ${FOLDER_SETTING} was unset; 0.3.0 reads the folder Meetings. To keep every folder, add this line to the workspace's .env: ${FOLDER_SETTING}="${EVERY_FOLDER}" (setup changes no .env).`
      )
    say(
      "the order: grant the new helper, run /fetch-voice-memos --dry-run until it exits 0, and only then remove the old entry and type RETIRE here.",
      "before RETIRE: every workspace on this Mac that has the connector must be on 0.3.0 first, or its next run will build the old helper again."
    )
    if (!o.retireNow && !newHelperRead(h))
      say(
        "RETIRE is asked once the new helper has read the store on this Mac: run setup again after the dry run exits 0 (or setup --retire-now)."
      )
    else if (!tty.in || !tty.out)
      say("RETIRE is a word typed in a terminal of your own; nothing was deleted (a session never runs this).")
    else {
      const word = await ask(`Type RETIRE to delete the earlier helper (${legacy.helpers.length}): `)
      if ((word ?? "").trim() === "RETIRE") {
        for (const f of legacy.helpers) retire(f.path)
        say(
          `the earlier helper is deleted. Its Full Disk Access entry, ${LEGACY_ENTRY}, stays until you remove it in System Settings.`
        )
      } else say("the word was not RETIRE; the earlier helper is left as it was.")
    }
  }
  const oldFiles = [...legacy.lists, ...(legacy.note ? [legacy.note] : [])]
  if (oldFiles.length > 0) {
    for (const f of legacy.lists)
      say(
        `0.2.0's list of copied memos is at ${named(f)}, found at ${f.from}: each workspace takes its ids at its first run here, so nothing 0.2.0 copied is copied again.`
      )
    if (legacy.note) say(`Release 1's last-run note is at ${legacy.note.path}.`)
    if (!fs.existsSync(files.baseline))
      say("FORGET is asked once this workspace has run here (its first run takes the old list's ids in).")
    else if (!tty.in || !tty.out) say("FORGET is a word typed in a terminal of your own; nothing was deleted.")
    else {
      say(
        "the old list and note hold file names, which hold memo titles. Every other workspace on this Mac must have run once first."
      )
      const word = await ask("Type FORGET to delete the old list and note: ")
      if ((word ?? "").trim() === "FORGET") {
        forget(legacy)
        say("the old list and note are deleted.")
      } else say("the word was not FORGET; the old list and note are left as they were.")
    }
  }

  // 5. what comes next
  say(
    `automatic intake: ${auto.on === true ? "on here" : "off on this Mac"} (npx dt-voice-memos auto on, a person's act, switches it on)`,
    `next: the folder (${FOLDER_SETTING} in the workspace's .env, or a Voice Memos folder named Meetings), then the first read: /fetch-voice-memos --dry-run (dt run @dreamteamer/connectors-macos voice-memos-step --dry-run).`
  )
  return code
}
