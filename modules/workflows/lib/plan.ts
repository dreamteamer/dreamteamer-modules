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

/** Swaps the whole tokens `$from` and `$to` for the run's range; `$today` and `$now` stay for the engine. */
export const fill = (filter: string, range: { from: string; to: string }) =>
  filter.replace(/\$(from|to)\b/g, (_, t: string) => (t === "from" ? range.from : range.to))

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

/** One filter object, parsed: a plain JSON object (not null, not an array), or null for anything else. */
export function parseFilter(raw: string): object | null {
  try {
    const v = JSON.parse(raw)
    return v && typeof v === "object" && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

/** The engine's filter operators. */
export const OPERATORS: ReadonlySet<string> = new Set([
  "_eq",
  "_neq",
  "_ieq",
  "_nieq",
  "_lt",
  "_lte",
  "_gt",
  "_gte",
  "_in",
  "_nin",
  "_null",
  "_nnull",
  "_empty",
  "_nempty",
  "_contains",
  "_ncontains",
  "_icontains",
  "_starts_with",
  "_istarts_with",
  "_ends_with",
  "_iends_with",
  "_between",
  "_nbetween",
  "_regex",
])
/** The `$` tokens a filter may hold: the engine reads `$today` and `$now`; the plan fills `$from` and `$to`. */
export const TOKENS: ReadonlySet<string> = new Set(["$today", "$now", "$from", "$to"])

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const tokenProblems = (v: unknown) =>
  [v]
    .flat(Infinity)
    .flatMap(x => (typeof x === "string" && x.startsWith("$") && !TOKENS.has(x) ? [`unknown token ${x}`] : []))

/** Problems with one filter object against one collection: every key at any depth of `_and`/`_or` must be a field of
 *  the collection; a condition object's keys are operators (each `$` value a token) or, on a reference field, a
 *  condition on the target one hop away. One string per fault, naming the key, the condition or the token. */
export function filterProblems(
  f: object,
  collection: string,
  fieldsOf: (collection: string) => Map<string, any> | null,
  hop = 0
): string[] {
  const out: string[] = []
  const fields = fieldsOf(collection)
  for (const [k, v] of Object.entries(f)) {
    if (k === "_and" || k === "_or") {
      if (!Array.isArray(v)) out.push(`${k} takes a list of filters`)
      else
        for (const c of v)
          out.push(...(isObject(c) ? filterProblems(c, collection, fieldsOf, hop) : [`${k} takes a list of filters`]))
      continue
    }
    const spec = fields?.get(k)
    if (!spec) {
      out.push(`${collection} has no field "${k}"`)
      continue
    }
    if (!isObject(v)) {
      out.push(...tokenProblems(v))
      continue
    }
    for (const [op, val] of Object.entries(v)) {
      if (OPERATORS.has(op)) {
        out.push(...tokenProblems(val))
        continue
      }
      if (op.startsWith("_")) {
        out.push(`unknown operator ${op}`)
        continue
      }
      // not a filter condition: a condition on the referenced record
      const targets = (Array.isArray(spec.type) ? spec.type : [spec.type]).filter(
        (t: unknown) => typeof t === "string" && fieldsOf(t) !== null
      )
      if (!targets.length) out.push(`${collection}.${k} is not a reference, so "${op}" cannot be a field of its target`)
      else if (hop >= 1) out.push(`${collection}.${k}.${op}: a filter reaches ONE hop`)
      else for (const t of targets) out.push(...filterProblems({ [op]: val }, t, fieldsOf, hop + 1))
    }
  }
  return out
}

/** Does a `where` require field `F` to be set? Its own key `F` with a bare value or any condition but exactly
 *  `{"_null":true}` or `{"_empty":true}`; one `_and` member that pins `F`; or every member of a non-empty `_or`. */
export function pinsField(where: unknown, field: string): boolean {
  if (!isObject(where)) return false
  if (field in where) {
    const v = where[field]
    const free =
      isObject(v) &&
      Object.keys(v).length === 1 &&
      ((Object.keys(v)[0] === "_null" && v._null === true) || (Object.keys(v)[0] === "_empty" && v._empty === true))
    if (!free) return true
  }
  if (Array.isArray(where._and) && where._and.some(m => pinsField(m, field))) return true
  if (Array.isArray(where._or) && where._or.length && where._or.every(m => pinsField(m, field))) return true
  return false
}

/** Why a step cannot be planned, or null: its `stop_where`'s shape and fields, then what its `decides` names. */
export function stepProblems(
  step: any,
  n: number,
  descriptor: { fields: Record<string, any> },
  scope: "record" | "collection",
  fieldsOf: (collection: string) => Map<string, any> | null = () => new Map(Object.entries(descriptor.fields))
): string | null {
  const at = label(n, step)
  const collection = collectionOf(step.collection)
  if (step.stop_where) {
    if (scope === "collection")
      return `${at} stop_where is set on a collection-scope step, which has no records to match`
    const f = parseFilter(step.stop_where)
    if (!f) return `${at} stop_where is not one JSON filter object`
    for (const p of filterProblems(f, collection, fieldsOf)) {
      let m: RegExpExecArray | null
      if ((m = /^(.+) has no field "(.+)"$/.exec(p)))
        return `${at} stop_where names ${m[2]}, which collections/${m[1]} does not have`
      if ((m = /^unknown operator (.+)$/.exec(p)))
        return `${at} stop_where uses ${m[1]}, which is not a filter operator`
      if ((m = /^unknown token (.+)$/.exec(p))) return `${at} stop_where uses ${m[1]}, which is not a filter token`
      return `${at} stop_where: ${p}`
    }
  }
  if (step.decides) {
    const F = step.decides
    if (!Array.isArray(descriptor.fields[F]?.enum))
      return `${at} decides ${F}, which is not an enum field of collections/${collection}`
    if (step.where && pinsField(parseFilter(step.where), F))
      return `${at} decides ${F}, which its where pins: it can never hold a record — use {"${F}":{"_null":true}} to restate "not answered yet"`
  }
  return null
}

interface Ctx {
  dt: Dt
  mode: "gated" | "supervised"
  range: { from: string; to: string }
  warnings: string[]
  entries: Map<string, any[]> // collection → its `dt next --json` entries, no ids
  fields: Map<string, Map<string, any> | null> // collection → its compiled fields (null: not compiled)
  roles: Map<string, { ref: string; name: string; holders: Holder[] }> // approver ref → the role and its holders
  journey: any[] | null // the journey's steps, when planning from one
  record: { collection: string; id: string } | null // --record
}

/** A collection's compiled fields — `compiled.fields` holds the engine's own `id`, `created`, `last_modified`. */
function fieldsOfIn(ctx: Ctx, collection: string): Map<string, any> | null {
  if (!ctx.fields.has(collection)) {
    const r = ctx.dt(["get", `collections/${collection}`, "--json"])
    const d = r.status === 0 ? JSON.parse(r.stdout) : null
    ctx.fields.set(collection, d ? new Map(Object.entries(d.compiled?.fields ?? d.fields ?? {})) : null)
  }
  return ctx.fields.get(collection)!
}

/** The step command's entries: every `dt next` entry of its collection whose command is the step's. */
function entriesOf(ctx: Ctx, collection: string, command: string): any[] {
  if (!ctx.entries.has(collection)) ctx.entries.set(collection, nextEntries(ctx.dt, collection))
  return ctx.entries.get(collection)!.filter(e => e.command === command)
}

/** A step's scope, read off its command's bindings; refused when they disagree, or when the command has more than one
 *  collection-scope binding on the collection (which one to run would be a guess). */
function scopeOf(ctx: Ctx, s: any, n: number): "record" | "collection" {
  if (!s.command) return "record"
  const collection = collectionOf(s.collection)
  const entries = entriesOf(ctx, collection, s.command)
  const scopes = [...new Set(entries.map(e => e.scope))]
  if (scopes.length > 1)
    throw new Refusal(`${label(n, s)} ${s.command} is bound to ${collection} at both record and collection scope`)
  if (scopes[0] !== "collection") return "record"
  if (entries.length > 1)
    throw new Refusal(`${label(n, s)} ${s.command} has several collection-scope bindings on ${collection}`)
  return "collection"
}

const RANGE_HINT = "YYYY-MM-DD..YYYY-MM-DD"
/** A collection-scope step runs once: `/<command> <from>..<to>` when its argument-hint takes a range, else the
 *  invocation the engine gives. The one invocation the plan composes, and only from the command's name and the range. */
function runOnce(ctx: Ctx, s: any, base: PlanStep): PlanStep {
  const [entry] = entriesOf(ctx, base.collection, s.command)
  const cmd = json(ctx.dt, ["get", s.command, "--json"], label(base.n, s))
  const hint = [cmd["argument-hint"] ?? []].flat().join(" ")
  const byRange = hint.includes(RANGE_HINT)
  return {
    ...base,
    scope: "collection",
    set: null,
    held: [],
    run_once: true,
    held_once: ctx.mode === "supervised" || !!s.stop,
    invocation: byRange
      ? `/${String(cmd.name ?? s.command.replace(/^commands\//, "")).replaceAll("/", ":")} ${ctx.range.from}..${ctx.range.to}`
      : (entry.invocation ?? null),
    invocation_from: byRange ? "range" : "engine",
  }
}

/** Every step's checks, before any step is walked: a refusal lists nothing. */
function checkSteps(ctx: Ctx, steps: any[]) {
  steps.forEach((s, i) => {
    const collection = collectionOf(s.collection)
    const fields = fieldsOfIn(ctx, collection)
    if (!fields) throw new Refusal(`${label(i + 1, s)} walks collections/${collection}, which is not compiled`)
    const problem = stepProblems(s, i + 1, { fields: Object.fromEntries(fields) }, scopeOf(ctx, s, i + 1), c =>
      fieldsOfIn(ctx, c)
    )
    if (problem) throw new Refusal(problem)
    if (s.approver) {
      if (!fieldsOfIn(ctx, "roles"))
        throw new Refusal(`${label(i + 1, s)} has an approver, and no roles collection is compiled`)
      if (ctx.dt(["get", s.approver, "--json"]).status !== 0)
        throw new Refusal(`${label(i + 1, s)} approver ${s.approver} does not exist`)
    }
  })
}

/** Null when the journey and the workflow align position by position, else the refusal: the same number of steps; a
 *  journey system step with a command faces the same command; a person step faces a step with a stop; a system step
 *  with only a screen faces anything. */
export function alignJourney(
  jSteps: any[],
  wSteps: any[],
  names: { journey: string; workflow: string } = { journey: "the journey", workflow: "the workflow" }
): string | null {
  if (jSteps.length !== wSteps.length)
    return `${names.journey} has ${jSteps.length} steps ↔ ${names.workflow} has ${wSteps.length}`
  for (let i = 0; i < jSteps.length; i++) {
    const j = jSteps[i] ?? {}
    const w = wSteps[i] ?? {}
    const both = (side: string) => `journey step ${i + 1} (${side}) ↔ workflow step ${i + 1} (${w.name})`
    if (j.system) {
      if (j.command && j.command !== w.command)
        return `${both(`system, ${j.command}`)}: names ${j.command}, the workflow step names ${w.command ?? "no command"}`
    } else if (!w.stop) return `${both(`person, ${j.screen ?? "no screen"}`)}: a person step needs a stop`
  }
  return null
}

const nameOf = (dt: Dt, ref: string) => {
  const r = dt(["get", ref, "--json"])
  if (r.status !== 0) return ref
  return JSON.parse(r.stdout).name ?? ref
}

/** A role and its holders: every value of every field of the compiled roles descriptor whose type is a compiled
 *  collection, each by its record's name (a dangling reference keeps the ref as its name). */
export function holdersOf(dt: Dt, roleRef: string): { ref: string; name: string; holders: Holder[] } {
  const role = json(dt, ["get", roleRef, "--json"], roleRef)
  const descriptor = json(dt, ["get", "collections/roles", "--json"])
  const collections = new Set(json(dt, ["list", "collections", "--json"]).map((c: any) => c.id ?? c.name))
  const holders: Holder[] = []
  for (const [field, spec] of Object.entries<any>(descriptor.compiled?.fields ?? descriptor.fields ?? {})) {
    const types = (Array.isArray(spec.type) ? spec.type : [spec.type]).filter((t: unknown) => collections.has(t))
    if (!types.length) continue
    for (const ref of [role[field] ?? []].flat())
      if (typeof ref === "string" && !holders.some(h => h.ref === ref)) holders.push({ ref, name: nameOf(dt, ref) })
  }
  return { ref: roleRef, name: role.name ?? roleRef, holders }
}

/** For each id: every mirror field of the collection that holds references on that record, each with its name. */
export function linkedOf(dt: Dt, collection: string, ids: string[]): PlanStep["linked"] {
  const out: PlanStep["linked"] = {}
  if (!ids.length) return out
  const descriptor = json(dt, ["get", `collections/${collection}`, "--json"])
  const mirrors = Object.entries<any>(descriptor.compiled?.fields ?? descriptor.fields ?? {})
    .filter(([, spec]) => spec.mirror_of)
    .map(([field]) => field)
  for (const id of ids) {
    const rec = mirrors.length ? json(dt, ["get", `${collection}/${id}`, "--json"]) : {}
    out[id] = mirrors.flatMap(field =>
      [rec[field] ?? []].flat().map((ref: string) => ({ field, ref, name: nameOf(dt, ref) }))
    )
  }
  return out
}

const and = (a: string | null, b: string) => (a ? `{"_and":[${a},${b}]}` : b)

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
    approver: s.approver ? (ctx.roles.get(s.approver) ?? holdersOf(dt, s.approver)) : null,
    decides: s.decides ? { field: s.decides, choices: fieldsOfIn(ctx, collection)!.get(s.decides).enum } : null,
    linked: {},
  }
  if (base.approver) ctx.roles.set(s.approver, base.approver)
  if (s.approver && s.command && !s.stop && mode === "gated")
    ctx.warnings.push(`${label(n, s)} has an approver but never holds a record`)
  if (ctx.journey) {
    const j = ctx.journey[n - 1] ?? {}
    Object.assign(base, { persona: j.persona ?? null, story: j.story ?? null, caption: j.caption ?? null })
  }
  let where = s.where ? fill(s.where, range) : null
  if (ctx.record && ctx.record.collection === collection)
    where = and(where ?? "{}", JSON.stringify({ id: ctx.record.id }))
  if (!s.command) {
    if (s.decides) where = and(where, JSON.stringify({ [s.decides]: { _null: true } }))
    const set = listIds(dt, collection, where, label(n, s))
    return { ...base, set, held: set, linked: linkedOf(dt, collection, set) }
  }
  if (scopeOf(ctx, s, n) === "collection") return runOnce(ctx, s, base)
  const entries = entriesOf(ctx, collection, s.command)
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
    linked: linkedOf(dt, collection, held),
  }
}

/** `<collection>/<id>` split at the longest compiled collection name that prefixes it, or a refusal. */
function recordOf(dt: Dt, ref: string): { collection: string; id: string } {
  const names: string[] = json(dt, ["list", "collections", "--json"]).map((c: any) => c.id ?? c.name)
  const collection = names.filter(c => ref.startsWith(`${c}/`)).sort((a, b) => b.length - a.length)[0]
  if (!collection || dt(["get", ref, "--json"]).status !== 0) throw new Refusal(`${ref} does not exist`)
  return { collection, id: ref.slice(collection.length + 1) }
}

/** Plan a workflow (`workflows/<id>`), or the workflow a journey names (`rnd/user-journeys/<id>`), over `ws`. */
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
    let workflow = target
    let journey: any = null
    if (/^rnd\/user-journeys\/.+/.test(target)) {
      const j = dt(["get", target, "--json"])
      if (j.status !== 0) throw new Refusal(`${target} does not exist`)
      journey = JSON.parse(j.stdout)
      if (!journey.workflow) throw new Refusal(`${target} names no workflow`)
      workflow = journey.workflow
    } else if (!/^workflows\/[^/]+$/.test(target))
      throw new Usage(`plan takes workflows/<id> or rnd/user-journeys/<id> — got ${target}`)
    const r = dt(["get", workflow, "--json"])
    if (r.status !== 0) throw new Refusal(`${workflow} does not exist`)
    const wf = JSON.parse(r.stdout)
    if (wf.status === "retired") throw new Refusal(`${workflow} is retired`)
    const steps: any[] = wf.steps ?? []
    const from = opts.fromStep ?? 1
    if (!Number.isInteger(from) || from < 1 || from > steps.length)
      throw new Usage(`--from-step takes a step number from 1 to ${steps.length} — got ${opts.fromStep}`)
    if (journey) {
      const misaligned = alignJourney(journey.steps ?? [], steps, { journey: target, workflow })
      if (misaligned) throw new Refusal(misaligned)
    }
    const ctx: Ctx = {
      dt,
      mode: wf.mode === "supervised" ? "supervised" : "gated",
      range,
      warnings: [],
      entries: new Map(),
      fields: new Map(),
      roles: new Map(),
      journey: journey ? (journey.steps ?? []) : null,
      record: opts.record ? recordOf(dt, opts.record) : null,
    }
    checkSteps(ctx, steps)
    const planned = steps.map((s, i) => (i + 1 >= from ? walkStep(ctx, s, i + 1) : null)).filter(Boolean)
    return {
      code: 0,
      plan: {
        workflow,
        status: wf.status === "active" ? "active" : "draft",
        mode: ctx.mode,
        journey: journey ? target : null,
        aligned: journey ? { journey: (journey.steps ?? []).length, workflow: steps.length } : null,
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
