// The throwaway workspace the cr-dt-011 pipeline tests (A1, A3, A7, A10, line 2) share: recordings and
// connectors-macos installed from this checkout into a fresh workspace under the system temp folder, a home of
// its own, and the process's own setup keys taken out, so what an item reads is that workspace alone.
//
// Nothing here runs `dt setup` with --allow or --authorize, performs a grant, or fetches a model.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { virginWorkspace, installPacked, closure, run, BIN } from "../../../tests/helpers/workspace.ts"

const made: string[] = []
/** Remove every folder this file made. Call from an `after` hook, beside the workspace helpers' cleanup. */
export const cleanupPipeline = () => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true }))
export const tmp = (prefix: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  made.push(d)
  return d
}

/** The keys these modules' items read: unset for every run, whatever the shell running the suite holds. */
const KEYS = /^(TRANSCRIPTION_|VOICE_MEMOS_|FILES_FOLDER$|INBOX_FOLDERS$|UV_PROJECT_ENVIRONMENT$)/
const unsetKeys = () =>
  Object.fromEntries(Object.keys(process.env).flatMap(k => (KEYS.test(k) ? [[k, undefined]] : [])))

export const appleSilicon = process.platform === "darwin" && process.arch === "arm64"

/** A folder of stand-ins that exit 0 and do nothing: nothing they stand for is ever run for real. */
export function standIns(names: string[]) {
  const bin = tmp("dtm-pipe-bin-")
  for (const n of names) fs.writeFileSync(path.join(bin, n), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  return bin
}

export type Pipeline = { root: string; home: string; env: Record<string, string | undefined> }

/**
 * A fresh workspace with `modules` and their closures installed from this checkout, compiled, with a home of its
 * own. `withEnvFile: false` removes the workspace's `.env` (a fresh clone has none); otherwise it keeps the three
 * template keys `virginWorkspace` writes, with `FILES_FOLDER`'s folder made.
 */
export function pipeline(
  modules: string[],
  { path: PATH, withEnvFile = true }: { path: string; withEnvFile?: boolean }
): Pipeline {
  const root = virginWorkspace()
  installPacked(root, [...new Set(modules.flatMap(m => [...closure(m)]))])
  if (withEnvFile) fs.mkdirSync(path.join(root, "files"), { recursive: true })
  else fs.rmSync(path.join(root, ".env"), { force: true })
  const home = tmp("dtm-pipe-home-")
  const env = { ...unsetKeys(), HOME: home, PATH, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) }
  const compiled = run(root, ["compile"], env)
  if (compiled.status !== 0) throw new Error(`compile failed:\n${compiled.stdout}${compiled.stderr}`)
  return { root, home, env }
}

export const dt = (p: Pipeline, args: string[]) => run(p.root, args, p.env)

/** `dt list env --json`, by the bare id within `env` (`FILES_FOLDER`, `ffmpeg`). */
export function items(p: Pipeline): Map<string, Record<string, any>> {
  const r = dt(p, ["list", "env", "--json"])
  if (r.status !== 0) throw new Error(r.stderr)
  return new Map(JSON.parse(r.stdout).map((i: Record<string, any>) => [i.id, i]))
}

/** `dt doctor`'s rows under each unit heading: `{ unit, mark, title, detail }`. */
export function doctorRows(p: Pipeline) {
  const r = dt(p, ["doctor"])
  const rows: { unit: string; mark: string; title: string; detail: string }[] = []
  let unit = ""
  for (const line of r.stdout.split("\n")) {
    const head = /^(\S.*?) — [A-Z-]+$/.exec(line)
    if (head) unit = head[1]
    const row = /^ {2}(\S) (.+?)(?: {2}(.*))?$/.exec(line)
    if (row && unit) rows.push({ unit, mark: row[1], title: row[2], detail: row[3] ?? "" })
  }
  return { rows, out: r.stdout + r.stderr, status: r.status }
}

/**
 * Run `dt <args>` on a pseudo-terminal, as a person at a prompt would, and answer every question: `n` to each
 * `[y/N]` consent, and enter (the default, or nothing) to an input prompt. So no action runs, and the consent
 * prompt is printed exactly as a person reads it. The pty is Python's standard library.
 */
export function onTerminal(p: Pipeline, args: string[]) {
  const driver = `
import json, os, pty, re, select, sys, time
argv, cwd = json.loads(sys.argv[1]), sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execv(argv[0], argv)
out, answered, quiet, deadline = b"", 0, 0.0, time.time() + 90
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.25)
    if r:
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        quiet = 0.0
        continue
    quiet += 0.25
    tail = re.sub(rb"\\x1b\\[[0-9;?]*[A-Za-z]", b"", out[answered:])
    if tail.rstrip().endswith(b"[y/N]"):
        os.write(fd, b"n\\n"); answered = len(out); quiet = 0.0
    elif quiet >= 1.5 and tail.rstrip().endswith(b":"):
        os.write(fd, b"\\n"); answered = len(out); quiet = 0.0
else:
    os.kill(pid, 9)
_, status = os.waitpid(pid, 0)
sys.stdout.write(re.sub(r"\\x1b\\[[0-9;?]*[A-Za-z]", "", out.decode("utf-8", "replace")))
sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else status >> 8)
`
  const env = { ...process.env, NO_COLOR: "1", ...p.env }
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]
  const r = spawnSync("python3", ["-I", "-c", driver, JSON.stringify([process.execPath, BIN, ...args]), p.root], {
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 120_000,
  })
  return { status: r.status, out: (r.stdout ?? "").replace(/\r\n/g, "\n"), stderr: r.stderr ?? "" }
}
