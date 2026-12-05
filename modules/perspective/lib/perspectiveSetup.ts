// The perspective SETUP UNIT (setup contribution, version 1): the Asana personal access token the
// perspective reads tickets with (ASANA_PAT) — in an env file, never in a record or a reply. The key is declared
// `secret: true` in package.json (cr-dt-012), so it is never on a command line: a person types it at
// `dt env set ASANA_PAT` in a terminal (the user file by default), or at dt setup's muted prompt. A value the
// prompt takes is an ENV ACTION the engine writes into this workspace's .env (confined, fingerprinted, refused when
// git would commit .env, never printed — cr-dt-007, D61); the unit names the key and declares no apply. A token any
// layer already holds (the shell, this workspace's .env, the user file) is satisfied, and never copied into
// .env (ENV D16): the engine fills an input from the layered value, so an input equal to it is not a new value.
const KEY = "ASANA_PAT"
const FIX = `dt env set ${KEY}`
/** What the engine hands a setup unit. */
interface SetupContext {
  root?: string
  env?: NodeJS.ProcessEnv
}

const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== ""

export function inspect(ctx: SetupContext) {
  const v = ctx.env?.[KEY]
  return {
    checks: [
      v && String(v).trim()
        ? {
            id: "perspective.asana",
            status: "configured",
            title: "ASANA_PAT",
            detail: "set (value never shown); whether Asana accepts it is unverified",
          }
        : {
            id: "perspective.asana",
            status: "missing",
            title: "ASANA_PAT",
            detail: "not set — Asana tickets stay out of the perspective",
            fix: FIX,
          },
    ],
  }
}

export function plan(ctx: SetupContext, inputs: Record<string, any> = {}) {
  const held = ctx.env?.[KEY]
  const given = inputs.asana_pat
  const v = filled(given) ? given : held
  const over = { ...ctx, env: { ...ctx.env, ...(filled(v) ? { [KEY]: v } : {}) } }
  const base = { id: "set-asana_pat", title: "write ASANA_PAT into this workspace's .env" }
  // a layer already holds the token, and no other value was typed: satisfied, nothing written or copied
  const action =
    filled(held) && (!filled(given) || String(given) === String(held))
      ? { ...base, state: "done", reason: `${KEY} is already set (value never shown)` }
      : {
          ...base,
          env: { [KEY]: filled(v) ? String(v) : undefined },
          state: filled(v) ? "ready" : "needs-input",
          ...(filled(v) ? {} : { reason: `${KEY} is a secret: type it at ${FIX} in a terminal` }),
        }
  return { checks: inspect(over).checks, actions: [action], needs: filled(v) ? [] : ["asana_pat"] }
}

export const SETUP_UNIT = Object.freeze({
  id: "perspective",
  version: 1,
  inputs: [
    {
      id: "asana_pat",
      kind: "string",
      env: KEY,
      required: false,
      title: "Asana token",
      prompt: "An Asana personal access token (optional; tickets are left out without it)",
    },
  ],
  inspect,
  plan,
})
