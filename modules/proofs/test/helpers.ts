// Test support for @dreamteamer/proofs: the shared tier-2 fixture with THIS package installed.
//
// `workspace()` is `tests/helpers/fixture.ts`'s workspace with `packages: ['proofs']` — the
// package linked under node_modules and declared as a dependency, so the engine activates the
// extension and discovers its content module exactly as it would in a stranger's workspace. Every
// command runs through the real CLI (`ws.dt(...)`); an in-process call binds the SAME engine API the
// fixture loaded (`bind(api)` below), never a second engine copy.
import fs from "node:fs"
import path from "node:path"
import * as fixture from "../../../tests/helpers/fixture.ts"
import { bind } from "../src/engine.ts"

export const { api, git, dt, dtStdin, dtIn, readFile, writeCollection, simpleCollection, compileError, GIT_ENV } =
  fixture
bind(api)

/** Every `<prefix><id>` the engine under test ships in one of its own source folders: a command is
 *  `commands/<path>` without `.command.md` (they nest: `commands/setup/run`), a binding
 *  `command-bindings/<id>`. Read off the engine's package, never off what proofs enumerates, so a
 *  coverage denominator is checked against an independent count. Engine 0.57.0 ships three of each
 *  (the setup commands bound to `env`); an older engine none. */
function engineShipped(folder: string, suffix: string): string[] {
  const root = path.join(fixture.ENGINE_DIR, folder)
  if (!fs.existsSync(root)) return []
  const out: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith(suffix)) out.push(`${folder}/${path.relative(root, p).slice(0, -suffix.length)}`)
    }
  }
  walk(root)
  return out.sort()
}
export const ENGINE_COMMANDS = engineShipped("commands", ".command.md")
export const ENGINE_BINDINGS = engineShipped("command-bindings", ".command-binding.yaml")

/**
 * A fresh workspace with @dreamteamer/proofs installed.
 *
 * @param {object} [opts]
 * @param {object} [opts.pkg]          keys merged into the workspace's `dreamteamer` section
 * @param {object} [opts.collections]  name → descriptor, written to the workspace module
 * @param {object} [opts.records]      collection → [fields], added through the Store (not committed)
 * @param {boolean}[opts.compile]      false → leave it uncompiled
 */
export function workspace(opts: any = {}): any {
  const w = fixture.workspace({ packages: ["proofs"], pkg: opts.pkg ?? {}, compile: false })
  fixture.ownNotes(w.root)
  for (const [name, d] of Object.entries(opts.collections ?? {})) writeCollection(w.root, name, d)
  const ws = api.findWorkspace(w.root)
  const handle = { ...w, ws, prove: (...a) => w.dt("prove", ...a) }
  if (opts.compile === false) return handle
  const out = w.dt("compile")
  if (out.code !== 0) throw new Error(`fixture compile failed:\n${out.stdout}\n${out.stderr}`)
  const store = new api.Store(ws)
  for (const [collection, rows] of Object.entries<any>(opts.records ?? {})) {
    for (const fields of rows) store.add(collection, { ...fields })
  }
  return { ...handle, store, out }
}

/** Write a proof source at `modules/default/proofs/<id>.proof.yaml`. The default `about` names the
 *  one skill every fixture has (the engine's), and the default is the cheapest valid gate. */
export function writeProof(root, id, fields = {}) {
  const file = path.join(root, "modules", "default", "proofs", `${id}.proof.yaml`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    api.dumpYaml({ name: id, about: ["skills/using-dreamteamer"], kind: "gate", steps: [{ run: "true" }], ...fields })
  )
  return file
}

/** Run `fn` with console output captured — for an in-process call whose chatter is not the point. */
export async function quietly(fn) {
  const lines = []
  const saved = { log: console.log, warn: console.warn, error: console.error }
  console.log = console.warn = console.error = (...a) => lines.push(a.join(" "))
  try {
    return { value: await fn(), lines }
  } finally {
    Object.assign(console, saved)
  }
}
