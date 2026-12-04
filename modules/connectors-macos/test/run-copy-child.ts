// A child process of the engine's tests: one runCopy (or one lock held) in a process of its own, so a test can
// kill it at a named point of the run, start two at once, or hold the lock while another process asks for it.
//
//   node run-copy-child.ts '<json>'
//     { mode: "run", home, workspace, role, program, env, waitMs?, killAt?, since?, previousUntil?, now? }
//       → prints the run's note as JSON; with killAt, SIGKILLs itself at that point of the run
//       with launchd: { prefix, program }: the shipped launcher, a test's label prefix, `program` its helper
//     { mode: "hold", home, key, role, holdMs, lockOptions?, startDelayMs? }
//       → after startDelayMs (a child slow to start, as on a loaded Mac), acquires the lock (waitMs 0), prints
//         {"held": true|false, "pid": …}, holds it holdMs, releases, prints {"released": <bool>}
import { runCopy } from "../lib/voiceMemos/engine.ts"
import { acquire } from "../lib/voiceMemos/lock.ts"
import { directLauncher } from "./launchers.ts"
import { launchdLauncher } from "../lib/voiceMemos/launcher.ts"
import { workspaceKey } from "../lib/voiceMemos/paths.ts"

const o = JSON.parse(process.argv[2])
const say = (x: unknown) => process.stdout.write(JSON.stringify(x) + "\n")

if (o.mode === "hold") {
  if (o.startDelayMs) await new Promise(resolve => setTimeout(resolve, o.startDelayMs))
  const lock = await acquire(o.role ?? "step", o.key, { waitMs: 0, home: o.home, ...(o.lockOptions ?? {}) })
  say({ held: lock !== null, pid: process.pid })
  if (lock) {
    await new Promise(resolve => setTimeout(resolve, o.holdMs ?? 1000))
    say({ released: lock.release() })
  }
} else {
  const launcher = o.launchd
    ? launchdLauncher({
        home: o.home,
        key: workspaceKey(o.workspace),
        program: o.launchd.program,
        labelPrefix: o.launchd.prefix,
      })
    : directLauncher({ program: o.program, home: o.home, env: o.env })
  const offset = o.nowOffsetMs ?? 0
  const note = await runCopy({
    workspace: o.workspace,
    role: o.role ?? "step",
    home: o.home,
    env: o.env,
    launcher,
    waitMs: o.waitMs,
    since: o.since,
    previousUntil: o.previousUntil,
    now: () => Date.now() + offset,
    at: point => {
      if (point === o.killAt) process.kill(process.pid, "SIGKILL")
    },
  })
  say(note)
}
