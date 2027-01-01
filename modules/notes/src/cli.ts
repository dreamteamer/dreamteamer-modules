// `dt notes <verb>`: the arguments, the locks and what is printed. Counts and reasons only, except `status --held`,
// which a person asks for to see which files wait for them.
import fs from "node:fs"
import path from "node:path"
import type { Workspace } from "dreamteamer"
import { dt } from "./engine.ts"
import { settings } from "./settings.ts"
import { lock, refusedFile, workspaceLock } from "./files.ts"
import { setup } from "./transcriber.ts"
import {
  counted,
  importStep,
  inboxPlan,
  matchStep,
  notesOf,
  tagStep,
  transcribeStep,
  whyNot,
  type Run,
} from "./steps.ts"
import { nameSpeakers } from "../lib/transcript.ts"

export const USAGE = [
  "  notes sync [--commit] [--dry-run]           (file the inbox's new audio as Notes, link each to its",
  "                                               call, transcribe on this machine, tag. Safe on a",
  "                                               schedule: one run at a time, nothing new writes",
  "                                               nothing. --commit commits the Notes it wrote,",
  "                                               and the calls they are on)",
  "  notes import [<file> … [--anyway]] [--dry-run]   (the first step alone, or the files named;",
  "                                               --anyway files one that was left for you)",
  "  notes match [<note> …] [--dry-run]          (link recordings to the call they are of, by time)",
  "  notes transcribe [<note> …] [--redo] [--speakers <n>] [--language <code>] [--dry-run]",
  "  notes tags [<note> …] [--dry-run]           (say in tags what each recording is and how far it got)",
  "  notes name <note> <n>=<name or ref> …       (say who Speaker <n> is, and write the transcript so)",
  "  notes status [--held]                       (what waits, and why. --held lists the files)",
  "  notes transcriber setup [--yes]             (the Python environment and models, sizes first)",
].join("\n")

class Refused extends Error {}
const FLAGS: Record<string, string[]> = {
  sync: ["commit", "dry-run"],
  import: ["anyway", "dry-run"],
  match: ["dry-run"],
  transcribe: ["redo", "speakers", "language", "dry-run"],
  tags: ["dry-run"],
  name: [],
  status: ["held"],
  transcriber: ["yes"],
}
const VALUED = ["speakers", "language"]

/** The words after a verb: the engine's parser gives a switch the word after it, so a switch hands that word back. */
function parse(verb: string, argv: string[]) {
  const pos: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) {
      pos.push(argv[i])
      continue
    }
    const [name, inline] = argv[i].slice(2).split(/=(.*)/s)
    if (!FLAGS[verb].includes(name)) throw new Refused(`unknown flag --${name}`)
    if (!VALUED.includes(name)) {
      if (inline !== undefined) throw new Refused(`--${name} takes no value`)
      flags[name] = true
    } else {
      const value = inline ?? argv[++i]
      if (!value || value.startsWith("--")) throw new Refused(`--${name} needs a value`)
      flags[name] = value
    }
  }
  return { pos, flags }
}

/** Notes named on the command line, as ids that exist. */
function named(run: Run, pos: string[]): string[] | undefined {
  if (!pos.length) return undefined
  const ids = run.store.ids("notes")
  return pos.map(p => {
    const id = p.replace(/^notes\//, "")
    if (!ids.has(id)) throw new Refused(`no Note ${id}`)
    return id
  })
}

export function notesCommand(ws: Workspace, argv: string[]): number {
  const [verb, ...rest] = argv
  if (!verb || !Object.hasOwn(FLAGS, verb)) {
    console.error(`usage:\n${USAGE}`)
    return 2
  }
  try {
    const { pos, flags } = parse(verb, rest)
    const run: Run = {
      ws,
      store: new dt.Store(ws),
      settings: settings(ws.root),
      dryRun: flags["dry-run"] === true,
      wrote: new Set(),
      say: line => console.log(line),
      failed: 0,
    }
    if (verb === "status") return status(run, flags.held === true)
    if (verb === "transcriber") {
      if (pos.length !== 1 || pos[0] !== "setup") throw new Refused("usage: dt notes transcriber setup [--yes]")
      return setup(ws.root, run.settings, flags.yes === true)
    }
    if (verb === "sync" && pos.length) throw new Refused("sync takes no Note: name one to match, transcribe or tags")
    return locked(run, () => {
      if (verb === "sync") sync(run, flags.commit === true)
      else if (verb === "import") {
        if (flags.anyway && !pos.length) throw new Refused("--anyway needs the file it is for")
        const files = pos.map(p => path.resolve(p))
        for (const f of files) if (!fs.existsSync(f)) throw new Refused(`no file ${f}`)
        importStep(run, inboxPlan(run, pos.length ? { files, anyway: flags.anyway === true } : {}))
      } else if (verb === "match") matchStep(run, named(run, pos))
      else if (verb === "tags") tagStep(run, named(run, pos))
      else if (verb === "name") name(run, pos)
      else {
        const speakers = flags.speakers === undefined ? undefined : Number(flags.speakers)
        if (speakers !== undefined && !(Number.isInteger(speakers) && speakers > 0 && speakers < 100))
          throw new Refused("--speakers takes a number of people")
        if (flags.language && !/^(auto|[a-z]{2,3})$/.test(flags.language as string))
          throw new Refused("--language takes auto or a language code, such as en")
        const only = named(run, pos)
        if (!only && (flags.redo || speakers)) throw new Refused("--redo and --speakers need the Note they are for")
        // a person's count is a wish to transcribe with it, whatever was there before
        transcribeStep(run, {
          only,
          redo: flags.redo === true || !!speakers,
          speakers,
          language: flags.language as string,
        })
      }
    })
  } catch (e) {
    if (e instanceof Refused || /^NOTES_/.test((e as Error).message)) {
      console.error(`✖ ${(e as Error).message}`)
      return 2
    }
    console.error(`✖ notes ${verb} did not finish (${whyNot(e)}); dt check says whether a record is broken`)
    return 1
  }
}

/** One run at a time in this workspace, and one at a time on each inbox root, which other workspaces may share. */
function locked(run: Run, work: () => void): number {
  const releases: (() => void)[] = []
  try {
    const files = [workspaceLock(run.ws.root), ...run.settings.inboxes.map(i => path.join(i.root, ".dt-notes.lock"))]
    for (const file of run.dryRun ? [] : files) {
      const release = lock(file)
      if (!release) {
        console.log("notes: another run is going; nothing done")
        return 0
      }
      releases.push(release)
    }
    work()
    return run.failed ? 1 : 0
  } finally {
    for (const release of releases) release()
  }
}

/** Run one step; an error nobody foresaw ends that step and not the ones after it, and is said without its text, which
 *  can quote a record. */
function step(run: Run, name: string, work: () => void): void {
  try {
    work()
  } catch (e) {
    run.failed++
    run.say(`notes ${name}: did not finish (${whyNot(e)}); dt check says whether a record is broken`)
  }
}

/** The Notes of a commit that was asked for and refused: the next `--commit` makes it. What a run without `--commit` wrote
 *  is not among them, since somebody chose to look at it first. */
function refused(run: Run): string[] {
  try {
    const ids = run.store.ids("notes")
    return (JSON.parse(fs.readFileSync(refusedFile(run.ws.root), "utf8")) as string[]).filter(id => ids.has(id))
  } catch {
    return []
  }
}

function sync(run: Run, commit: boolean): void {
  step(run, "import", () => importStep(run, inboxPlan(run)))
  step(run, "match", () => matchStep(run))
  step(run, "transcribe", () => transcribeStep(run))
  step(run, "tags", () => tagStep(run))
  if (run.dryRun) return
  const ids = [...new Set([...run.wrote, ...(commit ? refused(run) : [])])]
  if (!ids.length) return console.log("notes sync: nothing written")
  if (!commit) return console.log(`notes sync: ${ids.length} written, not committed`)
  const refs = ids.map(id => `notes/${id}`)
  const before = run.failed
  for (const out of dt.commitPending(run.store, { only: refs, message: `notes: ${refs.length} from dt notes sync` })) {
    if (out.sha) console.log(`notes sync: ${out.rows.length} records committed (${out.sha.slice(0, 9)})`)
    else {
      run.failed++
      const why = String(out.blocked ?? out.failed ?? out.pending ?? out.outside ?? "nothing pending").split("\n")[0]
      console.log(`notes sync: written, not committed (${why})`)
    }
  }
  if (run.failed > before) fs.writeFileSync(refusedFile(run.ws.root), JSON.stringify(ids))
  else fs.rmSync(refusedFile(run.ws.root), { force: true })
}

function name(run: Run, pos: string[]): void {
  const [note, ...pairs] = pos
  if (!note || !pairs.length) throw new Refused("usage: dt notes name <note> <n>=<name or users/… or contacts/…> …")
  const [id] = named(run, [note])
  const names = new Map<string, { name: string; ref?: string }>()
  for (const pair of pairs) {
    const m = /^(\d+)=(.+)$/s.exec(pair)
    if (!m) throw new Refused(`${pair} is not <n>=<name>`)
    const value = m[2].trim()
    const ref = /^(users|contacts)\/(.+)$/.exec(value)
    if (ref) {
      let who: string
      try {
        who = String(run.store.read(ref[1], ref[2]).fields.name ?? "")
      } catch {
        throw new Refused(`no record ${value}`)
      }
      names.set(`Speaker ${m[1]}`, { name: who || ref[2], ref: value })
    } else if (/[\n:]/.test(value) || !value) throw new Refused("a name is one line with no colon")
    else names.set(`Speaker ${m[1]}`, { name: value })
  }
  const fields = run.store.read("notes", id).fields
  let changes
  try {
    changes = nameSpeakers(fields, names)
  } catch (e) {
    throw new Refused((e as Error).message)
  }
  run.store.set("notes", id, changes)
  tagStep(run, [id])
}

function status(run: Run, held: boolean): number {
  const { plans, unread, shut, stop } = inboxPlan(run)
  const s = run.settings
  const bad = `${unread.length ? ` · could not be read ${unread.length}` : ""}${shut.length ? ` · folders that could not be opened ${shut.length}` : ""}`
  console.log(
    `inbox: ${s.inboxes.length} folder${s.inboxes.length === 1 ? "" : "s"}${s.missingRoots ? ` (${s.missingRoots} not on this machine)` : ""}` +
      (stop
        ? ` · ${plans.length} waiting, and nothing can be filed: ${stop}`
        : ` · to file ${plans.filter(p => p.action === "import").length} · left for you ${plans.filter(p => p.action === "held").length}`) +
      bad
  )
  const notes = notesOf(run).filter(n => n.fields.audio)
  const by = counted(notes.map(n => String(n.fields.transcription ?? "none")))
  console.log(`recordings: ${notes.length}${by ? ` · ${by}` : ""}`)
  const open = counted(
    notes.filter(n => !(n.fields.conversations ?? []).length && n.fields.sync?.match).map(n => n.fields.sync.match)
  )
  if (open) console.log(`on no call: ${open}`)
  if (held) {
    for (const p of stop ? [] : plans) if (p.action === "held") console.log(`  ${p.why}\t${p.file.path}`)
    for (const p of unread) console.log(`  could not be read\t${p}`)
    for (const p of shut) console.log(`  folder could not be opened\t${p}`)
  }
  return 0
}
