// The workspace's engine, for the env values this package reads (cr-dt-012). One reader of env values on a
// machine: the shell, then the workspace's .env, then the user file (`~/.config/dreamteamer/env`), each answered
// by the engine's `layeredEnv` — never by opening .env here. Loaded synchronously, so a setup unit's `inspect`
// can read it too: from the workspace's own node_modules first, then from beside this package (an installed
// module sits under the workspace's node_modules, so both name the same engine). One copy per module, as
// findWorkspace is: a module never imports another module's code.
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

/** One key's winning value and the layer it is read from, as the engine's `layeredEnv` answers. */
export interface LayeredValue {
  value: string
  source: "shell" | "workspace" | "user"
  hides: ("workspace" | "user")[]
}
/** The declarations of one env key (an item, a manifest entry or a unit input). */
export type EnvDecl = Record<string, unknown>
/** The part of the engine's API this package calls. Typed here, so the package builds against any engine. */
export interface EnvEngine {
  layeredEnv(ws: { root: string }, processEnv?: NodeJS.ProcessEnv): Map<string, LayeredValue>
  readEnvLayer(ws: { root: string }, layer: "workspace" | "user"): Map<string, string>
  openWorkspace(start?: string): Promise<{ root: string }>
  envDeclarations(ws: { root: string }): Map<string, EnvDecl[]>
  isSecret(key: string, decls: EnvDecl[]): boolean
  isSecretPath(key: string, decls: EnvDecl[]): boolean
}

/** How a person gets the engine back, in every no-engine message (cr-dt-012 h10). */
export const INSTALL_HINT =
  "install it in the workspace: npm install dreamteamer (or the workspace's own install, such as npm ci)"

/** No engine could be loaded: the caller stops and says so, and never falls back to reading .env itself. */
export class NoEngine extends Error {}

const loaded = new Map<string, EnvEngine>()

/** The engine's API, from `root`'s node_modules or else from beside this package; throws NoEngine. */
export function engineFor(root?: string | null): EnvEngine {
  const key = root ?? ""
  const hit = loaded.get(key)
  if (hit) return hit
  const errors: string[] = []
  for (const from of [root ? path.join(root, "package.json") : null, import.meta.url]) {
    if (!from) continue
    try {
      const api = createRequire(from)("dreamteamer") as EnvEngine
      if (typeof api.layeredEnv !== "function")
        throw new Error("this engine has no layeredEnv (it is older than the release that reads the user file)")
      loaded.set(key, api)
      return api
    } catch (e) {
      errors.push((e as Error).message.split("\n")[0])
    }
  }
  throw new NoEngine(
    `cannot load the dreamteamer engine${root ? ` for ${root}` : ""}: ${[...new Set(errors)].join("; ")} — ${INSTALL_HINT}`
  )
}

/** A key's value: a non-empty process value first, then the engine's layered value; null when no layer holds it. */
export function envValueOf(key: string, root: string | null | undefined, env: NodeJS.ProcessEnv = process.env) {
  const own = env[key]
  if (own !== undefined && own.trim() !== "") return own
  if (!root) return null
  return engineFor(root).layeredEnv({ root }, env).get(key)?.value ?? null
}

/** The two keys the account tools read: the OAuth client file and the credential store. */
export const CREDENTIAL_KEYS = ["GOOGLE_CLIENT_SECRET_PATH", "WORKSPACE_MCP_CREDENTIALS_DIR"]

/** The workspace a module's own command-line tool runs in: DT_WORKSPACE when set, else the nearest folder at or
 *  above `start` whose package.json has a `dreamteamer` section (the engine's own rule); null outside every one. */
export function workspaceRoot(start: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.DT_WORKSPACE && env.DT_WORKSPACE.trim()) return path.resolve(env.DT_WORKSPACE)
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    try {
      if (JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8")).dreamteamer) return d
    } catch {
      /* no package.json here, or not one of a workspace */
    }
    if (path.dirname(d) === d) return null
  }
}

/** `env` with each of `keys` set to the value the engine reads for it: a non-empty process value first, then the
 *  layered value (this workspace's .env, then the user file — cr-dt-012). A key no layer holds keeps what `env` has.
 *  Throws NoEngine only when a key is not in the process, a workspace is known and no engine loads. */
export function withLayered(
  keys: string[],
  root: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const out = { ...env }
  for (const key of keys) {
    const value = envValueOf(key, root, env)
    if (value !== null) out[key] = value
  }
  return out
}
