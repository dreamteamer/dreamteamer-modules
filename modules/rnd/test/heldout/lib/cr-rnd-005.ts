// Shared by the cr-rnd-005 held-out tests (h1–h6): a settled Northwind rnd workspace on the real engine, the lines
// `dt check` prints for one file, and the records bridge's build() over the rows the real engine lists — never rows
// typed by hand, so a value the engine reads differently from its YAML (a quoted "true") reaches build() as it is.
// Written by the test writer, not the builder.
import fs from "node:fs"
import path from "node:path"
import {
  rndWorkspace,
  rndWorkflowsWorkspace,
  put,
  run,
  seedNorthwind,
  seedJourneys,
  settle,
} from "../../helpers/rnd-workspace.ts"
import { normalize } from "../../../lib/prototype/node/config.ts"
import { build } from "../../../lib/prototype/node/export.ts"
import { readRecords } from "../../../lib/prototype/node/records.ts"

export { put, run, settle }

export const out = (r: { stdout?: string; stderr?: string }) => `${r.stdout ?? ""}${r.stderr ?? ""}`

/** the lines `dt check` prints under one file's header, up to the next unindented line */
export function linesFor(text: string, file: string): string[] {
  const all = text.split("\n")
  const at = all.findIndex(l => l.includes(file))
  if (at < 0) return []
  const end = all.findIndex((l, i) => i > at && /^\S/.test(l))
  return all.slice(at + 1, end < 0 ? undefined : end)
}

/** a Northwind workspace (two products, four screens, three stories, the two seeded journeys), settled */
export function seeded({ workflows = false } = {}) {
  const ws = workflows ? rndWorkflowsWorkspace() : rndWorkspace()
  seedNorthwind(ws)
  seedJourneys(ws)
  settle(ws)
  return ws
}

/** a journey record's text on grantee-portal; `steps` is the YAML under `steps:` (omit the key with null) */
export const journey = (key: string, steps: string | null, extra = "") =>
  `---\nkey: ${key}\nname: ${key}\nproducts:\n  - rnd/products/grantee-portal\n${extra}${steps == null ? "" : `steps:\n${steps}`}---\n`

export const journeyFile = (key: string) => `data/rnd/user-journeys/${key}.user-journey.md`

/** the playback modules the two seeded journeys need, so the export judges only what a test added */
export const SEEDED_PLAYBACK = {
  "apply-for-a-grant": { key: "apply-for-a-grant", steps: [{}, {}, {}, {}] },
  "see-the-home": { key: "see-the-home", steps: [{}, {}] },
}

/**
 * Export a prototype of both Northwind products from the workspace's records as the real engine lists them
 * (`dt list --json`, `dt get collections/... --json`), through build(). `playback` adds modules beside the seeded ones.
 */
export function exportFrom(ws: string, playback: Record<string, any> = {}) {
  const dir = path.join(ws, "northwind-proto")
  fs.mkdirSync(dir, { recursive: true })
  const c = normalize(
    {
      products: { "rnd/products/grantee-portal": { key: "gp" }, "rnd/products/back-office": { key: "bo" } },
      app: "__nw",
      registry: "public/app/screens/index.js",
    },
    dir
  )
  const dt = (args: string[]) => {
    const r = run(ws, args)
    if (r.status !== 0) throw new Error(`dreamteamer ${args.join(" ")} exited ${r.status}: ${out(r)}`)
    return r.stdout
  }
  const records = readRecords(c, { dt })
  return { records, result: build(c, records, { playback: { ...SEEDED_PLAYBACK, ...playback } }) }
}
