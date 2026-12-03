// Which Mac is this (spec 11.1). C/state/machine-id holds a random UUID and the Mac's hardware id
// (IOPlatformUUID, read with ioreg). The UUID is this Mac's id only while the hardware id read now equals the one
// in the file; when they differ, C came from another Mac (Migration Assistant, a restore) and this Mac is FOREIGN
// to that state. A new UUID is written for it only when asked (`auto on`, `--take-over`).
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { home as homeOf, layout } from "./paths.ts"
import { ioregPlatformUUID } from "./parse.ts"

/** Reads the Mac's hardware id; null when it cannot. Tests hand in their own. */
export type HardwareReader = () => string | null

export const IOREG = "/usr/sbin/ioreg"

/** The real reader: `ioreg -rd1 -c IOPlatformExpertDevice`, read only. */
export const readHardwareId: HardwareReader = () => {
  const r = spawnSync(IOREG, ["-rd1", "-c", "IOPlatformExpertDevice"], {
    encoding: "utf8",
    timeout: 15_000,
    stdio: ["ignore", "pipe", "ignore"],
  })
  return r.status === 0 ? ioregPlatformUUID(r.stdout ?? "") : null
}

export interface MachineState {
  id: string
  hardware: string | null
  foreign: boolean
}

function readFile(h: string): { id: string; hardware: string | null } | null {
  try {
    const o = JSON.parse(fs.readFileSync(layout(h).machineId, "utf8"))
    return typeof o?.id === "string" ? { id: o.id, hardware: typeof o.hardware === "string" ? o.hardware : null } : null
  } catch {
    return null
  }
}

/** This Mac's id and whether the state under C came from another Mac; null when no machine-id was written yet. */
export function machineState(h: string = homeOf(), read: HardwareReader = readHardwareId): MachineState | null {
  const file = readFile(h)
  if (!file) return null
  const now = read()
  return { id: file.id, hardware: file.hardware, foreign: now !== file.hardware }
}

/** The machine-id, written when there is none (or, with `renew`, when this Mac is foreign to it). */
export function ensureMachineId(
  h: string = homeOf(),
  read: HardwareReader = readHardwareId,
  { renew = false }: { renew?: boolean } = {}
): { id: string; hardware: string | null } {
  const state = machineState(h, read)
  if (state && (!state.foreign || !renew)) return { id: state.id, hardware: state.hardware }
  const fresh = { id: crypto.randomUUID(), hardware: read() }
  const file = layout(h).machineId
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const part = `${file}.part`
  fs.writeFileSync(part, JSON.stringify(fresh) + "\n", { mode: 0o600 })
  fs.renameSync(part, file)
  return fresh
}

/** `sysctl -n hw.model` (Mac15,3), or "Mac" when it cannot be read. */
export function hardwareModel(): string {
  const r = spawnSync("/usr/sbin/sysctl", ["-n", "hw.model"], { encoding: "utf8", timeout: 5_000 })
  return (r.status === 0 && r.stdout.trim()) || "Mac"
}

/** The Mac's default name in the intake file: `<hw.model> <the id's last four hex digits>`, no part of a person's name. */
export const macName = (id: string, model: string = hardwareModel()) => `${model} ${id.replace(/-/g, "").slice(-4)}`
