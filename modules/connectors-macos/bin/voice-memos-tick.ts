#!/usr/bin/env node
// The agent's tick (spec 12.3): what launchd starts for a workspace that switched automatic intake on, through the
// installed copy `C/app/<version>/tick.js --workspace-key <key>`. It reads only C (the tick cannot read the
// workspace: spec 3), makes no network call, prints one line of counts to its log (the plist's StandardOutPath), and
// always exits 0 unless its arguments are wrong: a tick that cannot copy says so in the log, and the doctor reads it.
//
// This file imports only node: builtins and lib/voiceMemos/ (what the installed copy carries).
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { tick, type TickOptions, type TickResult } from "../lib/voiceMemos/auto.ts"
import { errorLine } from "../lib/voiceMemos/errors.ts"

interface Sink {
  write(chunk: string | Uint8Array): unknown
}

/** The log's one line: the instant, the outcome, the runs and the counts; never a title or a path under the store. */
export function logLine(at: number, r: TickResult): string {
  const c = r.note?.counts
  const counts = c
    ? ` copied=${c.copied} already=${c.already} personal=${c.personal} unsettled=${c.unsettled} absent=${c.absent} disagreed=${c.disagreed} before_intake=${c.before_intake} in_spool=${c.in_spool}`
    : ""
  return `${new Date(at).toISOString()} tick ${r.outcome} runs=${r.runs}${counts}\n`
}

/** `--workspace-key <12 hex digits>`, and nothing else. */
export async function tickMain(
  argv: string[],
  { out = process.stdout, err = process.stderr, ...o }: Partial<TickOptions> & { out?: Sink; err?: Sink } = {}
): Promise<number> {
  let key: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--workspace-key" && /^[0-9a-f]{12}$/.test(argv[i + 1] ?? "")) key = argv[++i]
    else {
      err.write(`voice-memos-tick: unknown argument: ${argv[i]}\n`)
      return 2
    }
  }
  if (!key) {
    err.write("voice-memos-tick: --workspace-key <key> is required\n")
    return 2
  }
  const now = o.now ?? Date.now
  try {
    const r = await tick({ ...o, key })
    out.write(logLine(now(), r))
  } catch (e) {
    err.write(`${new Date(now()).toISOString()} tick error: ${errorLine(e)}\n`)
  }
  return 0
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  tickMain(process.argv.slice(2)).then(code => process.exit(code))
}
