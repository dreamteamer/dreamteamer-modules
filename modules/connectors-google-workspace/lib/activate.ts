// @dreamteamer/connectors-google-workspace — the engine extension entry (API 1). It contributes two setup
// units — `google-workspace` (the account credentials) and `meetings` (which calendars the calendar sync
// reads, moved in from @dreamteamer/meetings with its id unchanged) — and one namespaced command,
// `dreamteamer google-setup`, which reads the same inspect as the first unit. Nothing here starts the MCP
// server, opens a browser, refreshes a token or reaches the network.
import { inspect, plan, apply, redact, SetupRefusal } from "./googleSetup.ts"
import { SETUP_UNIT } from "./connectorsGoogleWorkspaceSetup.ts"
import { SETUP_UNIT as MEETINGS_UNIT } from "./meetingsSetup.ts"
import { CREDENTIAL_KEYS, withLayered } from "./engine.ts"

export const apiVersion = 1

export const USAGE =
  "  google-setup inspect|plan [--account <email>]…|apply create-credential-store --target-id <id> --parent-id <id> --workspace <root>  [--json]   Google Workspace setup: local checks, next steps and their effects (SETUP.md)"

const take = (argv: string[], name: string) => {
  const values: string[] = []
  for (let i = 0; i < argv.length; i++)
    if (argv[i] === name) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith("--"))
        throw new SetupRefusal("usage", `${name} needs a value.`)
      values.push(argv[++i])
    }
  return values
}

function render(result: Record<string, any>): string {
  const lines: string[] = []
  if (result.workspace) lines.push(`workspace: ${result.workspace.name ?? "(unnamed)"}  ${result.workspace.root}`)
  for (const c of result.checks ?? [])
    lines.push(`${c.state.padEnd(4)} ${c.status.padEnd(10)} ${c.label} — ${c.detail}`)
  for (const a of result.actions ?? [])
    lines.push(
      `action ${a.id}${a.account ? ` (${a.account})` : ""}: ${a.state}${a.reason ? ` — ${a.reason}` : ""}${a.effects ? `\n    effects: ${a.effects.join(" · ")}` : ""}${a.command && a.state === "ready" ? `\n    ${a.runBy === "owner" ? "owner runs" : "after approval"}: ${a.command.join(" ")}` : ""}`
    )
  if ("changed" in result)
    lines.push(result.changed ? `${result.action}: done` : `${result.action}: nothing to do — ${result.reason}`)
  return lines.join("\n")
}

/** The command body, with its inputs explicit so it can be exercised without the engine. */
export function setupCommand({
  root,
  argv = [],
  env = process.env,
  out = console.log,
  err = console.error,
}: {
  root: string
  argv?: string[]
  env?: NodeJS.ProcessEnv
  out?: (line: string) => void
  err?: (line: string) => void
}): number {
  const json = argv.includes("--json")
  const args = argv.filter(a => a !== "--json")
  try {
    const verb = args[0]
    const allowed = (
      {
        inspect: [] as string[],
        plan: ["--account"],
        apply: ["--workspace", "--target", "--target-id", "--parent-id"],
      } as Record<string, string[]>
    )[verb]
    if (!allowed) throw new SetupRefusal("usage", `Expected inspect, plan or apply.\n${USAGE}`)
    const positional: string[] = []
    for (let i = 1; i < args.length; i++) {
      if (args[i].startsWith("--")) {
        if (!allowed.includes(args[i])) throw new SetupRefusal("usage", `Unknown option ${args[i]}.`)
        i++
      } else positional.push(args[i])
    }
    if (positional.length > (verb === "apply" ? 1 : 0)) throw new SetupRefusal("usage", "Unexpected argument.")
    let result: Record<string, any>
    if (verb === "inspect") result = inspect({ root, env })
    else if (verb === "plan") result = plan({ root, env, accounts: take(args, "--account") })
    else
      result = apply({
        root,
        env,
        action: positional[0],
        workspace: take(args, "--workspace")[0],
        target: take(args, "--target")[0],
        targetId: take(args, "--target-id")[0],
        parentId: take(args, "--parent-id")[0],
      })
    out(json ? JSON.stringify(result, null, 2) : render(result))
    return 0
  } catch (error) {
    const refusal = error instanceof SetupRefusal
    const message = refusal ? error.message : `Setup step failed: ${redact(error.message)}`
    if (json) out(JSON.stringify({ error: refusal ? error.code : "failed", message }))
    else err(message)
    return refusal && error.code === "usage" ? 2 : 1
  }
}

export default function activate() {
  return {
    // the setup UNITS the engine drives (dt install / dt setup / dt status), the account unit first; the
    // `google-setup` verb stays as the alias the earlier SETUP.md taught
    setup: [SETUP_UNIT, MEETINGS_UNIT],
    commands: {
      "google-setup": {
        usage: USAGE,
        // the two credential keys as the engine reads them — the shell, this workspace's .env, the user file —
        // so the alias reads what dt status reads, and the plan's copied apply command finds the store (cr-dt-012)
        run: (ws: { root: string }, argv: string[]) =>
          setupCommand({ root: ws.root, argv, env: withLayered(CREDENTIAL_KEYS, ws.root) }),
      },
    },
    // no `doctor` of its own any more: the engine renders the unit's inspect as this capability's rows,
    // the never-locally-verifiable authorization row included — shown as unverified, never left out
  }
}
