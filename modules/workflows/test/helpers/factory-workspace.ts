// The shipped workflows on the real engine: workflows, the meeting modules, both connectors and rnd installed the
// npm way (packed), `customer-factory` and `software-factory` installed with `dt-workflows install`, compiled and
// checked. Built once per process, copied per call. `seedFactory` then writes records around today so every
// record-scope step with a `where` admits some and excludes others, and the four change-request shapes that reach
// `/rnd:review` through different bindings (cr-rnd-007 plan review round 2).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import yaml from "js-yaml"
import { virginWorkspace, installPacked, compileAndCheck, run } from "../../../../tests/helpers/workspace.ts"

export const MEETING_MODULES = [
  "assets",
  "users",
  "companies",
  "contacts",
  "engagements",
  "tasks",
  "meetings",
  "recordings",
  "meeting-docs",
]
export const FACTORY_MODULES = [
  "workflows",
  ...MEETING_MODULES,
  "connectors-google-workspace",
  "connectors-linkedin",
  "rnd",
]
export const CUSTOMER = "workflows/customer-factory"
export const SOFTWARE = "workflows/software-factory"

const made: string[] = []
let base: string | null = null

/** The installed, compiled, checked factory workspace, copied fresh per call. */
export function factoryWorkspace(): string {
  if (!base) {
    base = virginWorkspace()
    installPacked(base, FACTORY_MODULES)
    fs.writeFileSync(path.join(base, "package-lock.json"), "{}\n")
    compileAndCheck(base)
    const tool = path.join(base, "node_modules", "@dreamteamer", "workflows", "dist", "bin", "install.js")
    const r = spawnSync(process.execPath, [tool, "install", "customer-factory", "software-factory"], {
      cwd: base,
      encoding: "utf8",
    })
    if (r.status !== 0) throw new Error(`dt-workflows install: ${r.stderr}${r.stdout}`)
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dt-factory-"))
  made.push(root)
  fs.cpSync(base, root, { recursive: true, verbatimSymlinks: true })
  return root
}

export function cleanupFactory() {
  for (const r of made.splice(0)) fs.rmSync(r, { recursive: true, force: true })
  base = null // the base itself is a virginWorkspace: the suite's cleanup() removes it
}

const pad = (n: number) => String(n).padStart(2, "0")
/** An ISO datetime `days` from today at `hh`:00, with the local offset. */
export function at(days: number, hh = 10): string {
  const t = new Date()
  const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + days, hh, 0, 0)
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? "+" : "-"
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hh)}:00:00${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}
/** The run's range: seven days back to seven days ahead, as `--range` takes it. */
export const RANGE = `${at(-7).slice(0, 10)}..${at(7).slice(0, 10)}`

function put(ws: string, rel: string, fields: Record<string, unknown>, body = "") {
  const f = path.join(ws, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, `---\n${yaml.dump(fields, { lineWidth: -1 })}---\n${body}`)
}

/** `dt add <collection> --<field> <value>…`; returns the new record's id. */
function add(ws: string, collection: string, fields: Record<string, string>): string {
  const before = new Set(ids(ws, collection))
  const args = ["add", collection, ...Object.entries(fields).flatMap(([k, v]) => [`--${k}`, v])]
  const r = run(ws, args)
  if (r.status !== 0) throw new Error(`dt ${args.join(" ")}: ${r.stderr}${r.stdout}`)
  const added = ids(ws, collection).filter(id => !before.has(id))
  if (added.length !== 1) throw new Error(`dt ${args.join(" ")}: added ${added.join(", ") || "nothing"}`)
  return added[0]
}
export function ids(ws: string, collection: string): string[] {
  const r = run(ws, ["list", collection, "--json"])
  if (r.status !== 0) throw new Error(`dt list ${collection}: ${r.stderr}`)
  return JSON.parse(r.stdout).map((x: any) => x.id)
}

export interface Seeds {
  meetings: Record<string, string> // name → id
}

/** Records around today: for every record-scope step with a `where`, some its where admits and some it excludes. */
export function seedFactory(ws: string): Seeds {
  // companies: Northwind has no engagement (customer-factory step 10 offers it as a lead); Harbor Mutual has one
  put(ws, "data/companies/northwind.company.md", { name: "Northwind" })
  put(ws, "data/companies/harbor-mutual.company.md", { name: "Harbor Mutual" })
  put(ws, "data/engagements/harbor-mutual-pilot.engagement.md", {
    name: "Harbor Mutual pilot",
    company: "companies/harbor-mutual",
    stage: "client",
  })
  // meetings: two past client calls in the range (step 5 lists both), one summarised past call, one coming call, one
  // outside the range
  const meetings: Record<string, string> = {}
  for (const [name, starts, company] of [
    ["Northwind weekly", at(-2), "companies/northwind"],
    ["Northwind design review", at(-1, 11), "companies/northwind"],
    ["Harbor Mutual review", at(-3), "companies/harbor-mutual"],
    ["Northwind planning", at(2), "companies/northwind"],
    ["Northwind kickoff", at(-30), "companies/northwind"],
  ])
    meetings[name] = add(ws, "meetings", { name, starts, company })
  add(ws, "meeting-summaries", {
    name: "Harbor Mutual review summary",
    meeting: `meetings/${meetings["Harbor Mutual review"]}`,
  })
  // recordings: one new and unmatched, one old, matched and transcribed
  add(ws, "meeting-recordings", { name: "Northwind weekly audio", date: at(-2) })
  const old = add(ws, "meeting-recordings", { name: "Northwind kickoff audio", date: at(-30) })
  const oldFile = findFile(ws, "meeting-recordings", old)
  fs.writeFileSync(
    oldFile,
    fs
      .readFileSync(oldFile, "utf8")
      .replace(
        /^---\n/,
        `---\nmeeting: meetings/${meetings["Northwind kickoff"]}\ntranscription:\n  language: en\n  segments: 1\n`
      )
  )
  // contacts: one met this week and still a draft, one met a month ago
  put(ws, "data/contacts/priya-raman.contact.md", {
    name: "Priya Raman",
    company: "companies/northwind",
    status: "draft",
    recent_meeting_date: at(-2),
  })
  put(ws, "data/contacts/tom-whitfield.contact.md", {
    name: "Tom Whitfield",
    company: "companies/northwind",
    status: "draft",
    recent_meeting_date: at(-30),
  })
  // rnd: products, references, design docs, change requests, plans
  put(ws, "data/rnd/products/grantee-portal.product.md", { name: "Grantee portal", status: "building" })
  put(ws, "data/rnd/products/back-office.product.md", { name: "Back office", status: "idea" })
  put(ws, "data/rnd/references/competitor-walkthrough.reference.md", { name: "Competitor walkthrough", type: "flow" })
  put(ws, "data/rnd/references/competitor-onboarding.reference.md", {
    name: "Competitor onboarding",
    type: "flow",
    prd: "Rebuild the onboarding flow.",
  })
  const day = at(-5).slice(0, 10)
  const dd = (slug: string, name: string, status: string) => {
    put(ws, `data/rnd/design-docs/${day}--${slug}.design-doc.md`, {
      name,
      status,
      product: "rnd/products/grantee-portal",
      created: at(-5),
    })
    return `rnd/design-docs/${day}--${slug}`
  }
  const ddReady = dd("ready-design", "Ready design", "active")
  const ddDrafted = dd("drafted-design", "Drafted design", "draft")
  const cr = (key: string, fields: Record<string, unknown>) =>
    put(ws, `data/rnd/change-requests/${key}.change-request.md`, {
      key,
      name: key.replace(/-/g, " "),
      products: ["rnd/products/grantee-portal"],
      ...fields,
    })
  cr("cr-live", { status: "accepted", deployed_on: at(-1) })
  cr("cr-ready", { status: "suggested", design_docs: [ddReady] })
  cr("cr-drafted", { status: "suggested", design_docs: [ddDrafted] })
  cr("cr-fresh", { status: "suggested" })
  cr("cr-tested", { status: "accepted", tested_on: at(-1) })
  for (const [slug, status] of [
    ["draft-plan", "draft"],
    ["approved-plan", "approved"],
    ["done-plan", "done"],
  ])
    put(ws, `data/rnd/implementation-plans/${day}--${slug}.implementation-plan.md`, {
      name: slug.replace(/-/g, " "),
      status,
      created: at(-5),
    })
  for (const c of [
    "companies",
    "meetings",
    "meeting-recordings",
    "rnd/products",
    "rnd/design-docs",
    "rnd/change-requests",
    "rnd/implementation-plans",
  ]) {
    const r = run(ws, ["relations", "rebuild", c])
    if (r.status !== 0) throw new Error(`relations rebuild ${c}: ${r.stderr}${r.stdout}`)
  }
  return { meetings }
}

function findFile(ws: string, collection: string, id: string): string {
  const r = run(ws, ["get", `${collection}/${id}`, "--json"])
  if (r.status !== 0) throw new Error(`dt get ${collection}/${id}: ${r.stderr}`)
  return path.join(ws, JSON.parse(r.stdout).$file)
}
