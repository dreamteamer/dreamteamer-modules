// How the helper is started (spec 9.5): a one-shot launchd job, so the helper is its own subject for the Full Disk
// Access grant. The engine writes the plist into C/state/<key>/ (label `dev.dreamteamer.voice-memos-helper.<job>`,
// RunAtLoad, LaunchOnlyOnce, the helper and its arguments, no environment), `launchctl bootstrap gui/<uid>`, waits
// for C/run/<job>.json (120 s for probe and list, 30 minutes for export), then `launchctl bootout`, and removes the
// plist, C/tmp/<job>/ and the result file. Nothing goes into ~/Library/LaunchAgents for this.
//
// A helper that exits without an answer (it could not write inside C: exit 3, Task 1's deviation) is a launch
// failure as soon as launchd no longer holds the job, not a wait to the timeout: a LaunchOnlyOnce job that has run
// is gone from the domain (measured 3 Dec 2026: `launchctl print` answers "Could not find service").
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { C, layout, workspaceFiles } from "./paths.ts"

export type HelperVerb = "probe" | "list" | "export"
export interface LaunchResult {
  /** answered: the helper's JSON was read; timeout: none within the verb's time; launch-failed: the job ended without one */
  outcome: "answered" | "timeout" | "launch-failed"
  result: Record<string, any> | null
  exit?: number | null
  detail?: string
}
/**
 * Start the helper once with `<verb> --job <job> <args…>` and bring back its answer. `recover`, when the launcher
 * has one, removes what a dead run's starts left (the engine calls it under the Mac's lock, 9.3 step 1).
 */
export type Launcher = ((verb: HelperVerb, job: string, args: string[]) => Promise<LaunchResult>) & {
  recover?: () => void
}

export const HELPER_LABEL_PREFIX = "dev.dreamteamer.voice-memos-helper."
/** The one other prefix a launcher takes: a test's, which may be loaded into a person's real launchd domain. */
export const TEST_LABEL_PREFIX = "dev.dreamteamer.test."
export const TIMEOUTS: Record<HelperVerb, number> = { probe: 120_000, list: 120_000, export: 1_800_000 }
export const JOB = /^[a-z0-9-]{1,64}$/

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** The plist of one helper start: no environment, no KeepAlive, started once. */
export function oneShotPlist(label: string, programArguments: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `\t<key>Label</key><string>${xml(label)}</string>`,
    `\t<key>ProgramArguments</key><array>${programArguments.map(a => `<string>${xml(a)}</string>`).join("")}</array>`,
    "\t<key>RunAtLoad</key><true/>",
    "\t<key>LaunchOnlyOnce</key><true/>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n")
}

/**
 * Read C/run/<job>.json and remove it at once (a list result holds the folder's titles); null when there is none
 * or it is not whole JSON.
 */
export function readAnswer(c: string, job: string): Record<string, any> | null {
  const file = path.join(c, "run", `${job}.json`)
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return null
  }
  fs.rmSync(file, { force: true })
  try {
    const o = JSON.parse(text)
    return o && typeof o === "object" ? o : null
  } catch {
    return null
  }
}

export interface LaunchdOptions {
  home: string
  key: string
  /** the placed helper by default; a test's logic variant otherwise */
  program?: string
  /** appended after the verb's arguments (a test's `--test-home <dir>`) */
  extraArgs?: string[]
  labelPrefix?: string
  launchctl?: string
  uid?: number
  timeouts?: Partial<Record<HelperVerb, number>>
  pollMs?: number
}

/** The shipped launcher: real launchd, a one-shot job per start. */
export function launchdLauncher(o: LaunchdOptions): Launcher {
  const prefix = o.labelPrefix ?? HELPER_LABEL_PREFIX
  if (prefix !== HELPER_LABEL_PREFIX && !prefix.startsWith(TEST_LABEL_PREFIX))
    throw new Error(
      `a helper job's label starts with ${HELPER_LABEL_PREFIX} (or a test's ${TEST_LABEL_PREFIX}), not ${prefix}`
    )
  const c = C(o.home)
  const program = o.program ?? path.join(c, "helper", "dt-voice-memos-helper")
  const launchctl = o.launchctl ?? "launchctl"
  const uid = o.uid ?? process.getuid?.() ?? 0
  const domain = `gui/${uid}`
  const pollMs = o.pollMs ?? 200
  const ctl = (args: string[]) =>
    spawnSync(launchctl, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 })

  const launcher: Launcher = async (verb, job, args) => {
    if (!JOB.test(job)) throw new Error(`not a job id: ${JSON.stringify(job)}`)
    const label = `${prefix}${job}`
    const dir = workspaceFiles(o.key, o.home).dir
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const plist = path.join(dir, `${label}.plist`)
    fs.writeFileSync(plist, oneShotPlist(label, [program, verb, "--job", job, ...args, ...(o.extraArgs ?? [])]), {
      mode: 0o600,
    })
    const timeout = o.timeouts?.[verb] ?? TIMEOUTS[verb]
    const resultFile = path.join(c, "run", `${job}.json`)
    try {
      const boot = ctl(["bootstrap", domain, plist])
      if (boot.status !== 0)
        return { outcome: "launch-failed", result: null, exit: null, detail: `bootstrap exit ${boot.status}` }
      const deadline = Date.now() + timeout
      let lastLook = 0
      for (;;) {
        if (fs.existsSync(resultFile)) break
        if (Date.now() >= deadline) return { outcome: "timeout", result: null, exit: null }
        // once a second: has launchd let go of the job (it ran and exited) without an answer?
        if (Date.now() - lastLook >= 1000) {
          lastLook = Date.now()
          const print = ctl(["print", `${domain}/${label}`])
          if (print.status !== 0 && !fs.existsSync(resultFile))
            return { outcome: "launch-failed", result: null, exit: null, detail: "the job ended without an answer" }
          const exit = /last exit code = (-?\d+)/.exec(print.stdout ?? "")
          if (exit && /state = not running/.test(print.stdout ?? "") && !fs.existsSync(resultFile))
            return { outcome: "launch-failed", result: null, exit: Number(exit[1]) }
        }
        await new Promise(resolve => setTimeout(resolve, pollMs))
      }
      // the answer is renamed into place whole; read it, and remove it
      const result = readAnswer(c, job)
      return result
        ? { outcome: "answered", result }
        : { outcome: "launch-failed", result: null, detail: "no whole answer" }
    } finally {
      ctl(["bootout", `${domain}/${label}`])
      fs.rmSync(plist, { force: true })
      fs.rmSync(path.join(c, "tmp", job), { recursive: true, force: true })
      fs.rmSync(resultFile, { force: true })
    }
  }
  /**
   * Under the Mac's lock no other run starts a helper, so a one-shot plist of this prefix under any workspace's
   * C/state/<key>/ is a dead run's (a step killed while its job was loaded): its job is booted out and the plist
   * removed (test-stage finding: both were left, the label loaded).
   */
  launcher.recover = () => {
    const state = layout(o.home).state
    let keys: string[] = []
    try {
      keys = fs.readdirSync(state).filter(n => /^[0-9a-f]{12}$/.test(n))
    } catch {
      return
    }
    const mine = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([a-z0-9-]{1,64})\\.plist$`)
    for (const k of keys) {
      const dir = path.join(state, k)
      let names: string[] = []
      try {
        names = fs.readdirSync(dir)
      } catch {
        continue
      }
      for (const n of names) {
        const m = mine.exec(n)
        if (!m) continue
        ctl(["bootout", `${domain}/${prefix}${m[1]}`])
        fs.rmSync(path.join(dir, n), { force: true })
      }
    }
  }
  return launcher
}
