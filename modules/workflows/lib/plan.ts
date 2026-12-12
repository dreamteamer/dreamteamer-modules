// `npx dt-workflows plan` — the arithmetic of a workflow run, done once, over the CLI only.
//
// For each step: its record set (`dt list --where`), which of those the engine says are ready (`dt next --json`,
// every binding of the step's command), which of the ready ones wait for a person (the step's `stop`, its
// `stop_where`, or `mode: supervised`), which run without asking, and the engine's own invocation strings for each
// part. The runner walks this and never computes a set or edits an invocation. Nothing is written.
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

export type Dt = (args: string[]) => { status: number; stdout: string; stderr: string }

/** The engine, run in `ws`: DT_BIN (a script run with node), else the workspace's bin, else its package. */
export function dtFor(ws: string): Dt {
  const env = process.env.DT_BIN
  const bin = path.join(ws, "node_modules", ".bin", "dreamteamer")
  const pkg = path.join(ws, "node_modules", "dreamteamer", "bin", "dreamteamer.js")
  const [cmd, pre] =
    env && fs.existsSync(env) ? [process.execPath, [env]] : fs.existsSync(bin) ? [bin, []] : [process.execPath, [pkg]]
  return args => {
    const r = spawnSync(cmd, [...pre, ...args], {
      cwd: ws,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      timeout: 120_000,
    })
    return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? String(r.error ?? "") }
  }
}

const RANGE = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
/** The run's range: `YYYY-MM-DD..YYYY-MM-DD`, or seven days back to seven days ahead. Throws on a malformed one. */
export function rangeOf(arg: string | undefined, today = new Date()): { from: string; to: string } {
  if (arg === undefined) {
    const at = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
    return { from: ymd(at(-7)), to: ymd(at(7)) }
  }
  const m = RANGE.exec(arg)
  if (!m || Number.isNaN(Date.parse(m[1])) || Number.isNaN(Date.parse(m[2])))
    throw new Error(`--range takes YYYY-MM-DD..YYYY-MM-DD — got ${arg}`)
  return { from: m[1], to: m[2] }
}

export interface Holder {
  ref: string
  name: string
}
export interface PlanStep {
  n: number
  name: string
  command: string | null
  collection: string
  scope: "record" | "collection"
  set: string[] | null
  eligible?: string[]
  held: string[]
  run?: string[]
  run_invocation?: string[]
  held_invocation?: string[]
  run_once?: true
  held_once?: boolean
  invocation?: string | null
  invocation_from?: "range" | "engine"
  stop: string | null
  approver: { ref: string; name: string; holders: Holder[] } | null
  decides: { field: string; choices: string[] } | null
  persona?: string | null
  story?: string | null
  caption?: string | null
  linked: Record<string, { field: string; ref: string; name: string }[]>
}
export interface Plan {
  workflow: string
  status: "draft" | "active"
  mode: "gated" | "supervised"
  journey: string | null
  aligned: { journey: number; workflow: number } | null
  range: { from: string; to: string }
  record: string | null
  steps: PlanStep[]
  warnings: string[]
}
export type Planned = { code: 0; plan: Plan } | { code: 1; refusal: string } | { code: 2; usage: string }

/** A refusal: the plan stops, prints `✖ <message>` and exits 1. */
class Refusal extends Error {}
/** A usage error: exit 2. */
class Usage extends Error {}

const firstError = (r: { stdout: string; stderr: string }) =>
  (r.stderr + r.stdout)
    .split("\n")
    .find(l => l.startsWith("✖"))
    ?.replace(/^✖\s*/, "") ??
  (r.stderr + r.stdout).trim().split("\n")[0] ??
  "the engine failed"

/** Run the engine and parse its JSON; a non-zero exit refuses with the engine's own first `✖` line. */
function json(dt: Dt, args: string[], what?: string): any {
  const r = dt(args)
  if (r.status !== 0) throw new Refusal(what ? `${what}: ${firstError(r)}` : firstError(r))
  return JSON.parse(r.stdout)
}

/** The engine's `dt next` entries for one collection, optionally over some ids. */
function nextEntries(dt: Dt, collection: string, ids?: string[]): any[] {
  const args = ["next", collection, ...(ids ? ["--ids", ids.join(",")] : []), "--json"]
  const out = json(dt, args)
  return Array.isArray(out) ? out : (out.commands ?? [])
}

const fill = (filter: string, range: { from: string; to: string }) =>
  filter.replaceAll("$from", range.from).replaceAll("$to", range.to)

/** Ids `dt list <collection>` gives for a filter (JSON text), in the engine's order. */
function listIds(dt: Dt, collection: string, where: string | null, what: string): string[] {
  const args = ["list", collection, ...(where ? ["--where", where] : []), "--json"]
  return json(dt, args, what).map((r: any) => r.id)
}

/** The distinct non-null invocations the step command's entries give for these ids, in entry order. */
function invocations(dt: Dt, collection: string, command: string, ids: string[]): string[] {
  if (!ids.length) return []
  const out: string[] = []
  for (const e of nextEntries(dt, collection, ids))
    if (e.command === command && e.invocation && !out.includes(e.invocation)) out.push(e.invocation)
  return out
}

const collectionOf = (ref: string) => ref.replace(/^collections\//, "")
const label = (n: number, s: any) => `step ${n} (${s.name})`

interface Ctx {
  dt: Dt
  mode: "gated" | "supervised"
  range: { from: string; to: string }
  warnings: string[]
}

function walkStep(ctx: Ctx, s: any, n: number): PlanStep {
  const { dt, mode, range } = ctx
  const collection = collectionOf(s.collection)
  const base: PlanStep = {
    n,
    name: s.name,
    command: s.command ?? null,
    collection,
    scope: "record",
    set: null,
    held: [],
    stop: s.stop ?? null,
    approver: null,
    decides: null,
    linked: {},
  }
  const where = s.where ? fill(s.where, range) : null
  if (!s.command) {
    const set = listIds(dt, collection, where, label(n, s))
    return { ...base, set, held: set }
  }
  const entries = nextEntries(dt, collection).filter(e => e.command === s.command)
  const scopes = [...new Set(entries.map(e => e.scope))]
  if (scopes.length > 1)
    throw new Refusal(`${label(n, s)} ${s.command} is bound to ${collection} at both record and collection scope`)
  if (scopes[0] === "collection") throw new Refusal(`${label(n, s)}: a collection-scope step is not planned yet`)
  const set = listIds(dt, collection, where, label(n, s))
  if (!entries.length) return { ...base, set, eligible: [], held: [], run: [], run_invocation: [], held_invocation: [] }

  // eligible: the union of every binding's list, in the set's order
  const byId = new Map<string, string[]>()
  if (set.length)
    for (const e of nextEntries(dt, collection, set))
      if (e.command === s.command) for (const id of e.eligible ?? []) byId.set(id, [...(byId.get(id) ?? []), e.binding])
  const eligible = set.filter(id => byId.has(id))
  for (const id of eligible) {
    const bindings = byId.get(id)!
    if (bindings.length > 1) ctx.warnings.push(`${label(n, s)}: ${id} is eligible under ${bindings.join(", ")}`)
  }

  let held: string[] = []
  if (mode === "supervised" || (s.stop && !s.stop_where)) held = eligible
  else if (s.stop && s.stop_where && eligible.length) {
    const filter = `{"_and":[${fill(s.stop_where, range)},${JSON.stringify({ id: { _in: eligible } })}]}`
    const matched = new Set(listIds(dt, collection, filter, label(n, s)))
    held = eligible.filter(id => matched.has(id))
  }
  const runIds = eligible.filter(id => !held.includes(id))
  return {
    ...base,
    set,
    eligible,
    held,
    run: runIds,
    run_invocation: invocations(dt, collection, s.command, runIds),
    held_invocation: invocations(dt, collection, s.command, held),
  }
}

/** Plan a workflow (`workflows/<id>`) over the workspace `ws`. */
export function plan(
  ws: string,
  target: string,
  opts: { range?: string; record?: string; fromStep?: number; dt?: Dt } = {}
): Planned {
  const dt = opts.dt ?? dtFor(ws)
  try {
    let range: { from: string; to: string }
    try {
      range = rangeOf(opts.range)
    } catch (e: any) {
      throw new Usage(e.message)
    }
    if (!/^workflows\/[^/]+$/.test(target)) throw new Usage(`plan takes workflows/<id> — got ${target}`)
    const r = dt(["get", target, "--json"])
    if (r.status !== 0) throw new Refusal(`${target} does not exist`)
    const wf = JSON.parse(r.stdout)
    if (wf.status === "retired") throw new Refusal(`${target} is retired`)
    const steps: any[] = wf.steps ?? []
    const from = opts.fromStep ?? 1
    if (!Number.isInteger(from) || from < 1 || from > steps.length)
      throw new Usage(`--from-step takes a step number from 1 to ${steps.length} — got ${opts.fromStep}`)
    const ctx: Ctx = { dt, mode: wf.mode === "supervised" ? "supervised" : "gated", range, warnings: [] }
    const planned = steps.map((s, i) => (i + 1 >= from ? walkStep(ctx, s, i + 1) : null)).filter(Boolean)
    return {
      code: 0,
      plan: {
        workflow: target,
        status: wf.status === "active" ? "active" : "draft",
        mode: ctx.mode,
        journey: null,
        aligned: null,
        range,
        record: opts.record ?? null,
        steps: planned as PlanStep[],
        warnings: ctx.warnings,
      },
    }
  } catch (e) {
    if (e instanceof Refusal) return { code: 1, refusal: e.message }
    if (e instanceof Usage) return { code: 2, usage: e.message }
    throw e
  }
}

export const PLAN_USAGE =
  "       npx dt-workflows plan <workflows/<id> | rnd/user-journeys/<id>> [--range YYYY-MM-DD..YYYY-MM-DD] [--record <ref>] [--from-step N] [--json]"

const ids = (list: string[] | null | undefined) => (list && list.length ? list.join(", ") : "—")
/** One line per step, after the header; `--json` is the contract, this is for a person. */
export function planText(p: Plan): string {
  const head = `${p.workflow} (${p.status}, ${p.mode})${
    p.journey && p.aligned ? ` ← ${p.journey}: ${p.aligned.journey} ↔ ${p.aligned.workflow} steps aligned` : ""
  }`
  const lines = [head]
  for (const s of p.steps) {
    const parts = [`${s.n} ${s.name}`, s.command ?? "(a person)", s.collection]
    if (s.scope === "collection") {
      parts.push(`runs once: ${s.invocation ?? "—"}${s.held_once ? " (waits for a go)" : ""}`)
    } else {
      parts.push(`set ${s.set?.length ?? 0}`)
      if (s.command) parts.push(`eligible ${ids(s.eligible)}`, `run ${ids(s.run)}`)
      parts.push(`held ${ids(s.held)}`)
    }
    if (s.stop) {
      let stop = `stop: ${s.stop}`
      if (s.approver)
        stop += ` — ${s.approver.name} (${s.approver.holders.map(h => h.name).join(", ") || "no holders"})`
      if (s.decides) stop += ` · decides ${s.decides.field}`
      if (s.persona) stop += ` · the journey says ${s.persona}`
      parts.push(stop)
    }
    lines.push(parts.join("  "))
  }
  for (const w of p.warnings) lines.push(`⚠ ${w}`)
  return lines.join("\n")
}

/** `plan <target> [--range a..b] [--record ref] [--from-step N] [--json]` → 0 · 1 refusal · 2 usage. */
export function planMain(argv: string[], ws: string | null): number {
  const usage = (msg: string) => {
    console.error(`✖ ${msg}\nusage:${PLAN_USAGE.slice(6)}`)
    return 2
  }
  const takes = new Set(["--range", "--record", "--from-step"])
  const flags: Record<string, string> = {}
  const positional: string[] = []
  let asJson = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--json") asJson = true
    else if (takes.has(a)) {
      if (i + 1 >= argv.length) return usage(`${a} needs a value`)
      flags[a] = argv[++i]
    } else if (a.startsWith("--")) return usage(`unknown flag ${a}`)
    else positional.push(a)
  }
  if (!positional.length) return usage("plan needs a workflows/<id> or rnd/user-journeys/<id>")
  if (positional.length > 1)
    return usage(`unexpected argument ${positional.slice(1).join(" ")} — a range is passed as --range <from>..<to>`)
  if (!ws) return usage("no workspace here — run from inside one (a folder with package.json and package-lock.json)")
  let fromStep: number | undefined
  if (flags["--from-step"] !== undefined) {
    if (!/^-?\d+$/.test(flags["--from-step"]))
      return usage(`--from-step takes a step number — got ${flags["--from-step"]}`)
    fromStep = Number(flags["--from-step"])
  }
  const r = plan(ws, positional[0], { range: flags["--range"], record: flags["--record"], fromStep })
  if (r.code === 2) return usage(r.usage)
  if (r.code === 1) {
    console.error(`✖ ${r.refusal}`)
    return 1
  }
  console.log(asJson ? JSON.stringify(r.plan, null, 2) : planText(r.plan))
  return 0
}
