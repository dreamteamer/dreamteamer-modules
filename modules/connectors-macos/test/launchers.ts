// The stand-in launcher the engine's tests start the helper with: the logic variant, started directly as a child
// process (not through launchd) with `--test-home` at the temporary home, its answer read the way the shipped
// launcher reads it. No node:test import here: a child process of a test (run-copy-child.ts) uses it too.
//
// ⚠ Every start goes through `sandboxed()`'s rule in spirit: the home must lie in the temporary folder.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { readAnswer, type Launcher, type LaunchResult } from "../lib/voiceMemos/launcher.ts"
import { C } from "../lib/voiceMemos/paths.ts"

const TMP = fs.realpathSync(os.tmpdir())
const inTemp = (p: string) => path.resolve(p).startsWith(TMP + path.sep)

export interface Call {
  verb: string
  job: string
  args: string[]
  outcome: LaunchResult["outcome"]
}

/** Start `program` (the logic variant) directly, re-rooted at `home`; every call is recorded in `calls`. */
export function directLauncher({
  program,
  home,
  env,
  calls = [],
  timeoutMs = 120_000,
}: {
  program: string
  home: string
  env: Record<string, string>
  calls?: Call[]
  timeoutMs?: number
}): Launcher & { calls: Call[] } {
  if (!inTemp(program) || !inTemp(home))
    throw new Error("the stand-in launcher starts only a helper and a home in the temporary folder")
  const launcher = (async (verb, job, args) => {
    const child = spawn(program, [verb, "--job", job, ...args, "--test-home", home], {
      env: { ...env, HOME: home },
      stdio: "ignore",
    })
    const exit = await new Promise<number | null>(resolve => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL")
        resolve(null)
      }, timeoutMs)
      child.on("exit", code => {
        clearTimeout(timer)
        resolve(code)
      })
    })
    const result = readAnswer(C(home), job)
    const outcome: LaunchResult["outcome"] = result ? "answered" : exit === null ? "timeout" : "launch-failed"
    calls.push({ verb, job, args, outcome })
    return { outcome, result, exit }
  }) as Launcher & { calls: Call[] }
  launcher.calls = calls
  return launcher
}
