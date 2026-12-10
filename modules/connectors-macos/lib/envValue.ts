// One env key's value for the shell tool (`dt-voice-memos`), read by the engine (cr-dt-012): the shell, then this
// workspace's .env, then the user file. It replaces the tool's own `sed` over .env, and `dt resolve`, which renders
// only the workspace's own `dreamteamer.vars` (INBOX_FOLDERS is declared by its env record, recordings'
// `env-items/INBOX_FOLDERS.item.yaml`, ref `env/INBOX_FOLDERS`, not there).
//
//   node envValue.js <KEY> [<workspace root>]
//
// Exit 0: the value and a newline · 1: no layer holds it (the tool takes its default) · 2: refused — a key no
// installed package declares (by an env record, `env/<KEY>`, or a package.json entry), or one whose value is a secret or names a secret file (the engine's isSecret and
// isSecretPath answer, never a copy of them here) · 4: no engine could be loaded, or no workspace opened: the
// tool stops and copies nothing, never falls back to a default it cannot know is right.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { engineFor, type EnvEngine } from "./engine.ts"
import { findWorkspace } from "./findWorkspace.ts"

export const EXIT = { value: 0, unset: 1, refused: 2, noEngine: 4 } as const
const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The answer for one key, with what to print: the value on stdout, or the reason on stderr. */
export async function envValue(
  key: string,
  root: string | null,
  env: NodeJS.ProcessEnv = process.env,
  load: (root: string | null) => EnvEngine = engineFor
): Promise<{ code: number; out?: string; err?: string }> {
  if (!KEY.test(key ?? "")) return { code: EXIT.refused, err: `usage: envValue.js <KEY> [<workspace root>]` }
  let dt: EnvEngine
  try {
    dt = load(root)
  } catch (e) {
    return { code: EXIT.noEngine, err: `${(e as Error).message}` }
  }
  let ws: { root: string }
  try {
    ws = await dt.openWorkspace(root ?? process.cwd())
  } catch (e) {
    return {
      code: EXIT.noEngine,
      err: `the dreamteamer engine could not open a workspace at ${root ?? process.cwd()}: ${(e as Error).message.split("\n")[0]}`,
    }
  }
  const decls = dt.envDeclarations(ws).get(key) ?? []
  if (!decls.length)
    return { code: EXIT.refused, err: `${key} is declared by no installed package; envValue reads only declared keys` }
  if (dt.isSecret(key, decls) || dt.isSecretPath(key, decls))
    return { code: EXIT.refused, err: `${key} is a secret or names a secret file; envValue never prints it` }
  const held = dt.layeredEnv(ws, env).get(key)
  return held ? { code: EXIT.value, out: `${held.value}\n` } : { code: EXIT.unset }
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const [key, rootArg] = process.argv.slice(2)
  const root = rootArg ? (findWorkspace(rootArg) ?? path.resolve(rootArg)) : findWorkspace()
  const r = await envValue(key, root)
  if (r.out) process.stdout.write(r.out)
  if (r.err) process.stderr.write(`${r.err}\n`)
  process.exit(r.code)
}
