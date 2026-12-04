// What 0.1.x and 0.2.0 left on this Mac (spec 13): the earlier helper (built on the Mac; it takes paths and reads
// every folder), its copied-ids list and Release 1's last-run note. Each is looked for at its default path AND where
// the setting that moved it points, read from the process and from the workspace's .env as Release 1 read it:
// `VOICE_MEMOS_HELPER_DIR` for the helper's folder, `VOICE_MEMOS_STATE` for the list. Each found file is named with
// the setting that pointed there (finding `old-helper-found-only-at-its-default-path`).
//
// This file finds and names; it removes a file only when `retire` or `forget` is called, which `setup` and
// `uninstall` do after a person's typed word.
import fs from "node:fs"
import path from "node:path"
import { LEGACY } from "./paths.ts"

type Env = Record<string, string | undefined>

export interface Found {
  path: string
  /** what pointed there: `the default path`, or the setting and where it was read */
  from: string
  /** where the path leads, when the setting's own folder or the file itself is a symbolic link */
  real?: string
}

export interface Legacy {
  helpers: Found[]
  lists: Found[]
  /** a path where an earlier helper would be that is itself a symbolic link: named, never followed or deleted */
  links: Found[]
  /** Release 1's last-run note (it held file names, which held titles) */
  note: Found | null
}

/** One `NAME=value` line of a .env: the last such line, `export ` allowed, one pair of quotes taken off; null when none. */
export function envLine(root: string | null | undefined, name: string): string | null {
  if (!root) return null
  let text: string
  try {
    text = fs.readFileSync(path.join(root, ".env"), "utf8").replace(/^\uFEFF/, "")
  } catch {
    return null
  }
  let value: string | null = null
  const re = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=(.*)$`)
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line)
    if (!m) continue
    let v = m[1].trim()
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) v = v.slice(1, -1)
    value = v === "" ? null : v
  }
  return value
}

const expand = (p: string, h: string) => (p === "~" ? h : p.startsWith("~/") ? path.join(h, p.slice(2)) : p)

const isFile = (p: string) => {
  try {
    return fs.lstatSync(p).isFile()
  } catch {
    return false
  }
}
const isLink = (p: string) => {
  try {
    return fs.lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}
const realOf = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

/** A found file as setup and the doctor name it: its path, and where it leads when a link is on the way. */
export const named = (f: Found) => `${f.path}${f.real ? ` (through a link, at ${f.real})` : ""}`

/**
 * The earlier helper, list and note on this Mac, each once, with what pointed at it. A setting may lead through a
 * symbolic link (test-stage finding: such a list was never found, so FORGET was never asked, and a helper folder
 * reached through a link was named without where it led): a list is followed to its file, and a found file is named
 * with where it leads. A helper path that is itself a link is never followed: it is named in `links` and left alone.
 */
export function findLegacy({ env, root, home }: { env: Env; root: string | null; home: string }): Legacy {
  const helpers: Found[] = []
  const lists: Found[] = []
  const links: Found[] = []
  const add = (into: Found[], p: string | null | undefined, from: string, follow: boolean) => {
    if (!p) return
    const abs = path.resolve(expand(p, home))
    const fileLink = isLink(abs)
    if (fileLink && !follow) {
      const to = realOf(abs)
      if (!links.some(f => f.path === abs)) links.push({ path: abs, from, ...(to ? { real: to } : {}) })
      return
    }
    const real = realOf(abs)
    if (real === null || !isFile(real)) return
    if (into.some(f => f.path === abs || (f.real ?? f.path) === real)) return
    const viaLink = fileLink || isLink(path.dirname(abs))
    into.push({ path: abs, from, ...(viaLink && real !== abs ? { real } : {}) })
  }
  add(helpers, LEGACY.helper(home), "the default path", false)
  const dirProcess = env.VOICE_MEMOS_HELPER_DIR?.trim()
  if (dirProcess)
    add(helpers, path.join(dirProcess, "voice-memos-helper"), "VOICE_MEMOS_HELPER_DIR (this process)", false)
  const dirFile = envLine(root, "VOICE_MEMOS_HELPER_DIR")
  if (dirFile)
    add(helpers, path.join(dirFile, "voice-memos-helper"), "VOICE_MEMOS_HELPER_DIR (the workspace's .env)", false)
  add(lists, LEGACY.list(home), "the default path", true)
  add(lists, env.VOICE_MEMOS_STATE?.trim(), "VOICE_MEMOS_STATE (this process)", true)
  add(lists, envLine(root, "VOICE_MEMOS_STATE"), "VOICE_MEMOS_STATE (the workspace's .env)", true)
  const note = isFile(LEGACY.note(home)) ? { path: LEGACY.note(home), from: "the default path" } : null
  return { helpers, lists, links, note }
}

/** Delete one earlier helper, and its folder when that is left empty. Nothing else in the folder is touched. */
export function retire(helper: string) {
  fs.rmSync(helper, { force: true })
  try {
    fs.rmdirSync(path.dirname(helper))
  } catch {
    // not empty, or gone: left as it is
  }
}

/** Delete the earlier lists and Release 1's note (they hold titles in their file names); a list's link goes too. */
export function forget(legacy: Legacy) {
  for (const f of [...legacy.lists, ...(legacy.note ? [legacy.note] : [])]) {
    if (f.real) fs.rmSync(f.real, { force: true })
    fs.rmSync(f.path, { force: true })
  }
}
