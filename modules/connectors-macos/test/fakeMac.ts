// The fake Mac the agent's tests run on (moved out of auto.test.ts for amendment A's tests, cr-modules-020 Task 4b):
// a temporary home with a synthetic store, a workspace, a machine-id, a placed helper that is a stand-in file pinned
// to its own sha256 (or a copy of the assembled shipped helper), and a stand-in `launchctl` first on PATH that records
// each call and never reaches the real one. In-process runs start the helper through the stand-in launcher.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import {
  sandbox,
  sandboxed,
  buildLogicVariant,
  syntheticStore,
  storeOf,
  workspaceIn,
  sha256,
  FROZEN,
  type Sandbox,
  type SyntheticMemo,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import { main as step } from "../bin/voice-memos-step.ts"
import { autoOn, autoOff, tick, type AutoOptions } from "../lib/voiceMemos/auto.ts"
import { ensureMachineId } from "../lib/voiceMemos/machine.ts"
import { layout, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"

export const HW_A = "AAAAAAAA-0000-4000-8000-00000000000A"
export const HW_B = "BBBBBBBB-0000-4000-8000-00000000000B"
export const SETTLED: SyntheticMemo[] = [
  { id: "M-ONE", folder: 1, title: "2026 11 17 0930 northwind weekly dana sam" },
  { id: "M-TWO", folder: 1, title: "New Recording 3" },
  { id: "N-ONE", folder: 2, title: "northwind board" },
  { id: "P-ONE", folder: 3, title: "dentist" },
]

// ── the stand-in launchctl ─────────────────────────────────────────────────────────────────────────

export interface Ctl {
  dir: string
  calls(): string[][]
}

/** A launchctl on PATH that records each call and never reaches the real one. */
export function standinLaunchctl(sb: Sandbox): Ctl {
  const dir = path.join(sb.dir, "standin-bin")
  fs.mkdirSync(dir, { recursive: true })
  const log = path.join(sb.dir, "launchctl.log")
  const loaded = path.join(sb.dir, "launchctl.loaded")
  fs.writeFileSync(log, "")
  fs.writeFileSync(loaded, "")
  const script = `#!${process.execPath}
// a stand-in launchctl (test/auto.test.ts): records, never calls the real one
const fs = require("node:fs")
const { spawnSync } = require("node:child_process")
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n")
const loaded = () => fs.readFileSync(${JSON.stringify(loaded)}, "utf8").split("\\n").filter(Boolean)
const label = t => String(t).split("/").pop()
if (args[0] === "bootstrap") {
  const p = JSON.parse(spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", args[2]], { encoding: "utf8" }).stdout)
  if (p.Label.startsWith("dev.dreamteamer.voice-memos-auto.")) {
    fs.writeFileSync(${JSON.stringify(loaded)}, [...loaded().filter(l => l !== p.Label), p.Label].join("\\n") + "\\n")
    process.exit(0)
  }
  if (p.Label.startsWith("dev.dreamteamer.voice-memos-helper.")) {
    const r = spawnSync(${JSON.stringify(buildLogicVariant())}, [...p.ProgramArguments.slice(1), "--test-home", ${JSON.stringify(sb.home)}], { stdio: "ignore", env: { HOME: ${JSON.stringify(sb.home)} } })
    process.exit(0)
  }
  process.stderr.write("stand-in launchctl: refused label " + p.Label + "\\n")
  process.exit(5)
}
if (args[0] === "bootout") {
  const l = label(args[1])
  const was = loaded()
  fs.writeFileSync(${JSON.stringify(loaded)}, was.filter(x => x !== l).join("\\n") + "\\n")
  process.exit(was.includes(l) ? 0 : 3)
}
if (args[0] === "print") {
  if (loaded().includes(label(args[1] ?? ""))) { process.stdout.write("state = running\\n"); process.exit(0) }
  process.stderr.write("Could not find service\\n")
  process.exit(113)
}
process.exit(0)
`
  fs.writeFileSync(path.join(dir, "launchctl"), script, { mode: 0o755 })
  return {
    dir,
    calls: () =>
      fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map(l => JSON.parse(l)),
  }
}

// ── a fake Mac ─────────────────────────────────────────────────────────────────────────────────────

export interface Mac {
  sb: Sandbox
  ws: string
  key: string
  files: ReturnType<typeof workspaceFiles>
  pinned: string
  hw: string
  ctl: Ctl
  env: Record<string, string>
}

/** A stand-in file where the placed helper goes, pinned to its own sha256: checked, never started. */
export function placeStandIn(home: string): string {
  const file = layout(home).helper
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, "a stand-in for the placed helper\n", { mode: 0o755 })
  return sha256(file)
}

/** A copy of the assembled shipped helper, placed: what a child process checks against the package's pin. */
export function placeShipped(home: string): string {
  assert.ok(fs.existsSync(FROZEN.binary), `no assembled helper at ${FROZEN.binary}: npm run build first`)
  const file = layout(home).helper
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.copyFileSync(FROZEN.binary, file)
  fs.chmodSync(file, 0o755)
  return sha256(file)
}

export function mac(
  memos: SyntheticMemo[] = SETTLED,
  {
    hw = HW_A,
    storeOfMac = null as Mac | null,
    shipped = false,
    folders = undefined as Record<number, string> | undefined,
  } = {}
): Mac {
  const sb = sandbox()
  if (storeOfMac) {
    fs.mkdirSync(path.dirname(storeOf(sb.home)), { recursive: true })
    fs.symlinkSync(storeOf(storeOfMac.sb.home), storeOf(sb.home))
    fs.mkdirSync(path.join(sb.home, "Library", "Application Support"), { recursive: true })
  } else syntheticStore(sb.home, memos, folders)
  const ws = workspaceIn(sb)
  const key = workspaceKey(ws)
  const files = workspaceFiles(key, sb.home)
  ensureMachineId(sb.home, () => hw)
  const pinned = shipped ? placeShipped(sb.home) : placeStandIn(sb.home)
  const ctl = standinLaunchctl(sb)
  const env = sandboxed({ ...sb.env, PATH: `${ctl.dir}:${sb.env.PATH}` })
  const which = spawnSync("/bin/sh", ["-c", "command -v launchctl"], { env, encoding: "utf8" }).stdout.trim()
  assert.equal(which, path.join(ctl.dir, "launchctl"), "the stand-in launchctl is not first on PATH")
  return { sb, ws, key, files, pinned, hw, ctl, env }
}

export const sink = () => {
  let text = ""
  return { write: (chunk: unknown) => ((text += String(chunk)), true), text: () => text }
}
export const launcherOf = (m: Mac) => directLauncher({ program: buildLogicVariant(), home: m.sb.home, env: m.env })

/** The first read, as a person runs it: the step's dry run (the access row's `ready`). */
export async function firstRead(m: Mac) {
  const out = sink()
  const err = sink()
  const code = await step({
    argv: ["--dry-run"],
    platform: "darwin",
    env: m.env,
    home: m.sb.home,
    cwd: m.ws,
    out,
    err,
    launcher: launcherOf(m),
    pinned: m.pinned,
    hardware: () => m.hw,
  })
  assert.equal(code, 0, out.text() + err.text())
}

/** `auto on` in this process, the gate passed with a terminal and the typed word. */
export async function on(m: Mac, over: Partial<AutoOptions> & { word?: string } = {}) {
  const out = sink()
  const err = sink()
  let asked = 0
  const launcher = over.launcher ?? launcherOf(m)
  const code = await autoOn({
    root: m.ws,
    home: m.sb.home,
    env: m.env,
    platform: "darwin",
    tty: { in: true, out: true },
    ask: async () => {
      asked++
      return over.word ?? (over.takeOver ? "TAKE OVER" : "ON")
    },
    out,
    err,
    launcher,
    pinned: m.pinned,
    hardware: () => m.hw,
    model: () => "Mac15,3",
    userHome: () => m.sb.home,
    ...over,
  })
  return { code, out: out.text(), err: err.text(), asked, launcher }
}

export async function off(m: Mac) {
  const out = sink()
  const code = await autoOff({
    root: m.ws,
    home: m.sb.home,
    env: m.env,
    platform: "darwin",
    out,
    err: out,
    hardware: () => m.hw,
  })
  return { code, out: out.text() }
}

/** One tick of the agent, in this process; the launcher's calls are the helper starts. */
export async function tickOf(
  m: Mac,
  o: {
    now?: () => number
    sleep?: (ms: number) => Promise<void>
    storeMtime?: () => number | null
    launcher?: any
  } = {}
) {
  const launcher = o.launcher ?? launcherOf(m)
  const r = await tick({ key: m.key, home: m.sb.home, env: m.env, hardware: () => m.hw, ...o, launcher })
  return { ...r, starts: launcher.calls.length, launcher }
}

export const spool = (m: Mac) =>
  fs.existsSync(m.files.spool)
    ? fs
        .readdirSync(m.files.spool)
        .filter(f => f !== "held")
        .sort()
    : []
export const agentCalls = (m: Mac) => m.ctl.calls().filter(c => c.some(a => a.includes("voice-memos-auto")))
export const plutil = (file: string) =>
  JSON.parse(spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }).stdout)
