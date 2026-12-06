// `dt files status` and the doctor rows: what each drive looks like from this machine. No writes.
import fs from "node:fs"
import type { DoctorRow, ExtensionContext, Workspace } from "dreamteamer"
import { dt, type Api } from "./engine.ts"
import { filesCommand, type Flags } from "./cli.ts"
import { resolveDrivePath, envKeysOf, type EnvContext } from "./drives.ts"

/** Whether this account can list `p`: a folder that exists but cannot be read is not "never synced" (cr-dt-012 h11). */
function canRead(p: string): boolean {
  try {
    fs.accessSync(p, fs.statSync(p).isDirectory() ? fs.constants.R_OK | fs.constants.X_OK : fs.constants.R_OK)
    return true
  } catch {
    return false
  }
}

/** One row per drive: resolution, existence, readability and the index's counts. */
export function driveRows(ws: Workspace, store: InstanceType<Api["Store"]>) {
  const counts = new Map<string, { entries: number; missing: number; cloudOnly: number }>()
  for (const { fields } of store.readAll("files")) {
    const id = String(fields.drive ?? "")
      .split("/")
      .pop()
    const c = counts.get(id) ?? { entries: 0, missing: 0, cloudOnly: 0 }
    if (fields.status === "missing") c.missing++
    else c.entries++
    // a missing entry keeps the last `local` it had, which says nothing about this machine now
    if (fields.local === false && fields.status !== "missing") c.cloudOnly++
    counts.set(id, c)
  }
  const ctx = dt.envContext(ws) as EnvContext
  return [...store.readAll("file-drives")].map(({ id, fields }) => {
    const where = resolveDrivePath(fields, ctx, dt.renderTemplate)
    const c = counts.get(id) ?? { entries: 0, missing: 0, cloudOnly: 0 }
    return {
      id,
      name: fields.name,
      template: fields.path,
      vars: envKeysOf(fields.path),
      path: where.path ?? null,
      skipped: where.skipped ?? null,
      exists: where.path ? fs.existsSync(where.path) : false,
      readable: where.path ? fs.existsSync(where.path) && canRead(where.path) : false,
      last_synced: fields.last_synced ?? null,
      ...c,
    }
  })
}

type DriveRow = ReturnType<typeof driveRows>[number]

/** A drive's state in words. `dt files status` lists the folder — that is its job; the doctor's detail names the
 *  drive and the key its path reads, never the folder (cr-dt-012, line 3: an ordinary path in no other listing). */
const folderOf = (r: DriveRow) =>
  r.vars.length ? `the folder ${r.vars.join(" and ")} name${r.vars.length > 1 ? "" : "s"}` : "its folder"
const describe = (r: DriveRow, { forDoctor = false } = {}) =>
  r.skipped
    ? r.skipped
    : !r.exists
      ? forDoctor
        ? `drive ${r.id}: ${folderOf(r)} does not exist on this machine`
        : `${r.path} does not exist on this machine`
      : !r.readable
        ? forDoctor
          ? `drive ${r.id}: ${folderOf(r)} cannot be read by this account`
          : `${r.path} cannot be read by this account`
        : `${r.entries} entries · ${r.missing} missing · ${r.cloudOnly} cloud-only · ${r.last_synced ? `synced ${r.last_synced}` : "never synced"}`

/** The engine's layered reader, where the running engine has it: the layer that holds each key. */
type Layered = (ws: Workspace) => Map<string, { source: "shell" | "workspace" | "user" }>
/** Where each key is held, in the engine's words for its layer: a fix names that file, never .env by default. */
function heldIn(api: Api, ws: Workspace, keys: string[]): string {
  const layered = (api as unknown as { layeredEnv?: Layered }).layeredEnv
  const held = typeof layered === "function" ? layered(ws) : new Map<string, { source: string }>()
  const words: Record<string, string> = {
    shell: "in the shell's environment",
    workspace: "in this workspace's .env",
    user: "in the user file",
  }
  return keys
    .map(k => {
      const source = held.get(k)?.source
      return source ? `${k} ${words[source]}` : `${k} (dt env set ${k})`
    })
    .join(" and ")
}

/** `dt files status [--json]` */
export function statusCommand(ws: Workspace, pos: string[], flags: Flags): number {
  const store = new dt.Store({ root: ws.root, pkg: ws.pkg })
  if (!store.descriptors.has("file-drives")) {
    console.error("dt files: the file-drives collection is not compiled — run `dreamteamer compile`")
    return 2
  }
  const rows = driveRows(ws, store)
  if (flags.json) console.log(JSON.stringify({ drives: rows }, null, 2))
  else for (const r of rows) console.log(`${r.id} (${r.name}) — ${describe(r)}`)
  return 0
}

/** The doctor's rows: bad when a declared drive does not resolve, exist or read here, warn when never synced or cloud-only entries exist, ok otherwise. */
export function doctorFiles({ root, ws, dt: api }: ExtensionContext): DoctorRow[] {
  const store = new api.Store({ root, pkg: ws.pkg })
  if (!store.descriptors.has("file-drives")) return []
  const { declared } = api.envContext(ws) as EnvContext
  const fixFor = (r: DriveRow) => {
    // every reason resolveDrivePath gives about `index` names it: out of range, several lines, no variable, not a whole number
    if (r.skipped && /\bindex\b/.test(r.skipped)) return `set or correct index on file-drives/${r.id}`
    if (!r.vars.length) return "give the drive a ${env:NAME} path"
    const undeclared = r.vars.filter(k => !declared.includes(k))
    if (undeclared.length)
      return `declare ${undeclared.join(", ")} in dreamteamer.vars (package.json), then set it with dt env set`
    if (r.exists && !r.readable)
      return `give this account read access to ${folderOf(r)}, or set ${heldIn(api, ws, r.vars)} to a folder it can read`
    return `set ${heldIn(api, ws, r.vars)}, or start the sync client that mounts it`
  }
  return driveRows(ws, store).map(r => {
    const label = `drive ${r.id}`
    if (r.skipped || !r.exists || !r.readable)
      return { label, state: "bad", detail: describe(r, { forDoctor: true }), fix: fixFor(r) }
    if (!r.last_synced)
      return { label, state: "warn", detail: describe(r, { forDoctor: true }), fix: `dreamteamer files sync ${r.id}` }
    if (r.cloudOnly)
      return {
        label,
        state: "warn",
        detail: describe(r, { forDoctor: true }),
        fix: "open the folder in the sync client and keep it available offline to hash and preview those files",
      }
    return { label, state: "ok", detail: describe(r, { forDoctor: true }) }
  })
}

filesCommand.handlers.status = statusCommand
