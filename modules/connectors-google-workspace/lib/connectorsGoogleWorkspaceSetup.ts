// The google-workspace SETUP UNIT — what the engine's `dt install`, `dt setup` and `dt status` drive
// (setup contribution, version 1). It wraps the module's own inspect / plan / apply (googleSetup.mjs):
// the checks are the same rows, the actions the same actions, with each effect as { kind, detail } and
// the planned action handed back to apply verbatim (its preview carries the target and parent id the
// apply is bound to). One action is the unit's own: a path the person names with --input (or the declared default
// store the setup creates) is recorded in this workspace's `.env` — an ENV ACTION the engine writes (cr-dt-007, D61),
// so the next `dt status` and the next `dt setup` read it back rather than forget it. A key the engine's layered
// reader already finds — the shell, this workspace's .env, the user file — is satisfied, whatever its source, and
// never copied into .env (cr-dt-012, ENV Q1, D16, D18). Sign-in and the live read stay the owner's — runBy 'owner', run only under
// `dt setup google-workspace --authorize` in a terminal — and a successful live read leaves a dated
// receipt the next inspect turns into `ready`, for as long as that account's credential is still stored.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import {
  inspect as inspectLocal,
  plan as planLocal,
  apply as applyLocal,
  STORE_NAMED,
  type CheckRow,
} from "./googleSetup.ts"
import { credentialPath } from "./access.ts"

/** What the engine hands a setup unit. */
interface SetupContext {
  root: string
  env?: NodeJS.ProcessEnv
  receiptDir?: string
}

/** The inputs this unit declares. */
interface Inputs {
  credentials_dir?: string
  client_secret?: string
  account?: string
}

/** An action of the plan, as `apply` receives it back. */
interface UnitAction {
  id: string
  title?: string
  state?: string
  reason?: string
  account?: string
  effects?: { kind: string; detail: string }[]
  preview?: Record<string, any>
  command?: string[]
  evidence?: unknown
  runBy?: string
  kind?: string
  env?: Record<string, string | undefined>
}

export const UNIT_ID = "google-workspace"
const DEFAULT_STORE = path.join(os.homedir(), ".config", "google-workspace-mcp", "credentials")
const KEYS = { credentials_dir: "WORKSPACE_MCP_CREDENTIALS_DIR", client_secret: "GOOGLE_CLIENT_SECRET_PATH" }

/** The home the unit judges paths against: the environment's (a test's temp HOME included), else the process's. */
const homeOf = (ctx: SetupContext) => (ctx.env?.HOME && String(ctx.env.HOME).trim() ? ctx.env.HOME : os.homedir())

/** The environment the module's own functions read, with the unit's inputs laid over it. */
const envWith = (ctx: SetupContext, inputs: Inputs = {}): NodeJS.ProcessEnv => ({
  ...ctx.env,
  ...(inputs.client_secret ? { GOOGLE_CLIENT_SECRET_PATH: inputs.client_secret } : {}),
  ...(inputs.credentials_dir ? { WORKSPACE_MCP_CREDENTIALS_DIR: inputs.credentials_dir } : {}),
})
const SUFFIX = ".verified.json"
const receiptFile = (ctx: SetupContext, account: string) =>
  path.join(ctx.receiptDir, `${encodeURIComponent(account)}${SUFFIX}`)
/** Every receipt, with the account it was written for (an older receipt carries it only in its name). */
const receipts = (ctx: SetupContext): { account?: string; at?: string }[] => {
  try {
    return fs
      .readdirSync(ctx.receiptDir)
      .filter(f => f.endsWith(SUFFIX))
      .map(f => {
        const r = JSON.parse(fs.readFileSync(path.join(ctx.receiptDir, f), "utf8"))
        return { ...r, account: r.account ?? decodeURIComponent(f.slice(0, -SUFFIX.length)) }
      })
  } catch {
    return []
  }
}

/** One effect string of the module ('kind: detail') as the engine's { kind, detail }; the module's
 *  'machine-file' and 'account-access' spellings map onto the engine's five kinds. */
const KIND: Record<string, string> = {
  "machine-file": "machine",
  "account-access": "account",
  network: "network",
  download: "download",
  "workspace-file": "workspace-files",
}
const effect = (text: string) => {
  const m = /^([a-z-]+):\s*(.*)$/s.exec(text)
  return m ? { kind: KIND[m[1]] ?? m[1], detail: m[2] } : { kind: "machine", detail: text }
}

export function inspect(ctx: SetupContext) {
  const env = envWith(ctx)
  const { checks } = inspectLocal({ root: ctx.root, env })
  const by = Object.fromEntries(checks.map(c => [c.id, c.status]))
  // a receipt counts only while the credential it proved is still stored: an account whose file is gone
  // has to be signed in and read again
  const store = by["google.credential-store"] === "configured" ? env.WORKSPACE_MCP_CREDENTIALS_DIR : null
  const seen = receipts(ctx).filter(r => store && r.account && fs.existsSync(credentialPath(store, r.account)))
  // the module says `blocked` for a row it cannot evaluate until an INPUT arrives; to the engine that
  // is `missing` (an input fixes it), and so is the runtime row (an owner install fixes it — D59). `blocked`
  // is kept for what nothing the person does next fixes: a store other users can read, a client file
  // inside the workspace — the rows that must be undone first
  const pathsMissing = by["google.client-config"] !== "configured" || by["google.credential-store"] !== "configured"
  const status = (c: CheckRow) => {
    if (c.status !== "blocked") return c.status
    if (c.id === "google.runtime") return "missing" // uvx absent: an owner install fixes it — the module degrades to configured, naming it (D59)
    if (c.id === "google.stored-accounts" && by["google.credential-store"] !== "configured") return "missing"
    if (c.id === "google.credential-placement" && pathsMissing && !/Unsafe placement/.test(c.detail)) return "missing"
    return "blocked"
  }
  return {
    checks: checks.map(c => {
      // the fix of a row is the command that settles it; the sign-in is `dt setup <unit> --authorize`
      const row = {
        id: c.id,
        status: status(c),
        title: c.label,
        detail: c.detail,
        fix: c.id === "google.account-authorization" ? `dt setup ${UNIT_ID} --authorize` : c.fix,
        evidence: c.evidence,
      }
      // the one check only a live read settles: a receipt from `verify-account-read` makes it ready, dated
      if (c.id === "google.account-authorization" && seen.length) {
        const latest = seen
          .map(r => r.at)
          .sort()
          .at(-1)
        return {
          ...row,
          status: "ready",
          detail: `${seen.length} account(s) verified on this computer`,
          evidence: { at: latest, accounts: seen.length },
        }
      }
      return row
    }),
  }
}

const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== ""
/** A path as the engine reads it: a leading `~` against the unit's home, then resolved. */
const asPath = (v: unknown, home: string) => path.resolve(String(v).replace(/^~(?=$|[\\/])/, home))

/** The unit's own action: the paths the person gave, as an env action — every given key in one action, so a
 *  half-written .env cannot happen; whether .env already holds them, and the write, are the engine's. The engine
 *  fills an input from the layered value when no flag gives one (`unitEnv`, the shell over this workspace's .env
 *  over the user file), so an input equal to the value a layer already holds is no new value: that key is
 *  satisfied where it is, and never copied into .env (ENV D16). */
function settingsAction(ctx: SetupContext, inputs: Inputs = {}): UnitAction {
  const home = homeOf(ctx)
  const env: Record<string, string> = {}
  for (const [id, key] of Object.entries(KEYS) as [keyof typeof KEYS, string][]) {
    const given = inputs[id]
    if (!filled(given)) continue
    const held = ctx.env?.[key]
    if (filled(held) && asPath(held, home) === asPath(given, home)) continue
    env[key] = String(given)
  }
  const action = {
    id: "record-settings",
    title: "record the credential store and the OAuth client file the person gave in this workspace's .env",
  }
  if (Object.keys(env).length) return { ...action, env, state: "ready" }
  if (filled(ctx.env?.[KEYS.credentials_dir]))
    return {
      ...action,
      state: "done",
      reason: `${KEYS.credentials_dir} is already set where the engine reads it; nothing is copied between files`,
    }
  return {
    ...action,
    env: { [KEYS.credentials_dir]: undefined },
    state: "needs-input",
    reason: "credentials_dir is required",
  }
}

export function plan(ctx: SetupContext, inputs: Inputs = {}) {
  const env = envWith(ctx, inputs)
  const accounts = inputs.account ? [inputs.account] : []
  const p = planLocal({ root: ctx.root, env, accounts, home: homeOf(ctx) })
  const needs: string[] = []
  if (!env.GOOGLE_CLIENT_SECRET_PATH) needs.push("client_secret") // a sign-in prerequisite, not an install one (D41)
  if (!accounts.length) needs.push("account")
  const settings = settingsAction(ctx, inputs)
  const actions: UnitAction[] = [
    settings,
    ...p.actions.map(a => ({
      id: a.id,
      title: a.title ?? a.id,
      account: a.account,
      effects: (a.effects ?? []).map(effect),
      preview: a.preview,
      command: a.command,
      evidence: a.evidence,
      runBy: a.runBy === "owner" ? "owner" : "engine",
      ...(a.id === "verify-account-read" ? { kind: "verify" } : {}),
      state: a.state === "needs-input" ? "needs-input" : a.state,
      ...(a.reason ? { reason: a.reason } : {}),
    })),
  ]
  return { checks: inspect(ctx).checks, actions, needs }
}

export function apply(
  ctx: SetupContext,
  action: UnitAction,
  inputs: Inputs = {}
): { ok: boolean; changed: string[]; message: string } {
  const env = envWith(ctx, inputs)
  try {
    if (action.state === "done")
      return { ok: true, changed: [], message: `nothing to do — ${action.reason ?? "already done"}` }
    if (action.id === "create-credential-store") {
      const r = applyLocal({
        root: ctx.root,
        action: action.id,
        targetId: action.preview?.targetId,
        parentId: action.preview?.parentId,
        workspace: ctx.root,
        env,
        home: homeOf(ctx),
      })
      // the key, never the path (cr-dt-012, line 3), in the message and in `changed` alike: dt setup --json prints
      // `changed` whole, and the engine stages only paths inside the workspace from it, which these folders never are
      const also = r.changed ? r.made.length - 1 : 0
      return {
        ok: true,
        changed: [],
        message: r.changed
          ? `created ${STORE_NAMED} (owner-only${also ? `, with ${also} parent folder(s)` : ""})`
          : `nothing to do — ${r.reason}`,
      }
    }
    // the owner's steps, run only when the engine was told --authorize in a terminal: the module's own
    // commands, the owner present for the consent screen; a verified read leaves its receipt
    if (action.id === "authorize-account" || action.id === "verify-account-read") {
      if (!action.command) return { ok: false, changed: [], message: action.reason ?? "not ready" }
      const r = spawnSync(action.command[0], action.command.slice(1), {
        cwd: ctx.root,
        env,
        stdio: "inherit",
        timeout: 600_000,
      })
      if (r.status !== 0)
        return { ok: false, changed: [], message: `${action.command[0]} exited ${r.status ?? r.error?.message}` }
      if (action.id === "verify-account-read") {
        fs.mkdirSync(ctx.receiptDir, { recursive: true })
        const file = receiptFile(ctx, action.account)
        fs.writeFileSync(
          file,
          JSON.stringify(
            {
              what: "one read-only Drive search succeeded",
              account: action.account,
              at: new Date().toISOString().slice(0, 10),
            },
            null,
            2
          ) + "\n"
        )
        return { ok: true, changed: [file], message: "verified read — receipt written" }
      }
      return { ok: true, changed: [], message: "consent completed for this account" }
    }
    return { ok: false, changed: [], message: `unknown action ${action.id}` }
  } catch (error) {
    return { ok: false, changed: [], message: error.message } // the engine redacts a failed apply's message (D67)
  }
}

export const SETUP_UNIT = Object.freeze({
  id: UNIT_ID,
  version: 1,
  inputs: [
    {
      id: "credentials_dir",
      kind: "path",
      env: KEYS.credentials_dir,
      required: true,
      default: DEFAULT_STORE,
      title: "credential store",
      prompt: "Where should account credentials be kept (outside the workspace, outside synced folders)?",
    },
    {
      id: "client_secret",
      kind: "secret-path",
      env: KEYS.client_secret,
      required: false,
      title: "OAuth client file",
      prompt: "Path to your Desktop OAuth client file (needed to sign in; never read)",
    },
    {
      id: "account",
      kind: "string",
      required: false,
      title: "account",
      prompt: "The Google account to connect (named explicitly)",
    },
  ],
  inspect,
  plan,
  apply,
})
