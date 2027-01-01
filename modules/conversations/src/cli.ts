// `dt conversations calls --from-events <file|->`: Google Calendar events, as JSON, into calls. It reads what it is
// given and never the network, so any reader that prints the events works.
import fs from "node:fs"
import type { Workspace } from "dreamteamer"
import { dt } from "./engine.ts"
import { planCalls, reportLine, type CalendarEvent } from "../lib/calls.ts"

export const AUTHOR = "scripts/conversations-calls@0.1.0"

export const USAGE = [
  "  conversations calls --from-events <file|-> [--calendar <name>] [--dry-run]",
  "                                              (a JSON array of Google Calendar events, from a file",
  "                                               or stdin, into calls: a new one added, a moved or",
  "                                               renamed one updated, a cancelled one closed. Prints",
  "                                               counts only)",
].join("\n")

const die = (message: string) => {
  console.error(`✖ ${message}`)
  return 2
}

export function conversationsCommand(ws: Workspace, argv: string[]): number {
  const [verb, ...rest] = argv
  if (verb !== "calls") return die(`usage:\n${USAGE}`)
  const { flags, pos } = dt.parseArgs(rest)
  const unknown = Object.keys(flags).filter(f => !["from-events", "calendar", "dry-run"].includes(f))
  if (unknown.length || pos.length)
    return die(`unknown argument ${[...unknown.map(f => `--${f}`), ...pos][0]}\n${USAGE}`)
  const from = flags["from-events"]
  if (typeof from !== "string") return die(`--from-events takes a file, or - for stdin\n${USAGE}`)
  if (flags["dry-run"] !== undefined && flags["dry-run"] !== true) return die("--dry-run takes no value")
  let events: CalendarEvent[]
  try {
    const read = JSON.parse(fs.readFileSync(from === "-" ? 0 : from, "utf8"))
    events = Array.isArray(read) ? read : read?.items
  } catch (e) {
    return die(
      `the events could not be read: ${e instanceof SyntaxError ? "not JSON" : ((e as NodeJS.ErrnoException).code ?? "error")}`
    )
  }
  if (!Array.isArray(events)) return die("the events are not a JSON array (nor an object with `items`)")

  const store = new dt.Store(ws)
  const has = (c: string) => {
    try {
      return !!store.descriptor(c)
    } catch {
      return false
    }
  }
  const byEmail = new Map<string, string>()
  // a person who is both keeps the user record: users are read last
  for (const c of ["contacts", "users"]) {
    if (!has(c)) continue
    for (const { id, fields } of store.readAll(c) as Iterable<{ id: string; fields: Record<string, any> }>) {
      const email = String(fields.email ?? "")
        .trim()
        .toLowerCase()
      if (email.includes("@")) byEmail.set(email, `${c}/${id}`)
    }
  }
  const known = [...store.readAll("conversations")] as { id: string; fields: Record<string, any> }[]
  const calendar = typeof flags.calendar === "string" ? flags.calendar : undefined
  const { actions, report } = planCalls(events, known, { calendar, byEmail, now: Date.now(), author: AUTHOR })
  const dryRun = flags["dry-run"] === true
  let failed = 0
  if (!dryRun)
    for (const a of actions)
      try {
        if (a.type === "add") store.add("conversations", a.fields, { id: a.id })
        else store.set("conversations", a.id, a.changes)
      } catch (e) {
        failed++
        report[a.type === "add" ? "added" : "updated"]--
        // the fields it names, never their values: a value can be a title or an address
        const text = String((e as Error).message)
        const fields = [...new Set([...text.matchAll(/^\s*field ([\w.]+)/gm)].map(m => m[1]))]
        console.error(
          `  ${a.id}: not written (${fields.length ? `its ${fields.join(", ")} was refused` : "the engine refused it"})`
        )
      }
  console.log(reportLine(report, { dryRun, failed }))
  return failed ? 1 : 0
}
