// cr-dt-012 p-env-records-agree (plan 2, Task 8; ENV D30, ESI D18): a key this plan declares `scope: workspace` or
// `secret: true` keeps that on its package.json object entry (WORK_CALENDARS in connectors-google-workspace,
// ASANA_PAT in perspective). Where the same key also has an env record (`env-items/<KEY>.item.yaml`, the record's
// id its key), the two must agree on `scope` and `secret`. Three proofs:
//   1. the sources: every first-party object entry that states `scope` or `secret` agrees with every env record of
//      the same key, in any package (an unstated record `scope` is its default, `user`);
//   2. compile accepts the packages as they ship, and `dt env --json` reads the entries' scope and secret;
//   3. a record planted beside an entry is accepted when it agrees and refused, naming both, when it does not.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { cleanup, run, MODULES, moduleIds, pkgOf } from "./helpers/workspace.ts"
import { tempHome } from "./helpers/tempHome.ts"
import { layeredWorkspace, userHome, spawnEnv } from "./helpers/layered.ts"

after(cleanup)

type Stated = { scope?: string; secret?: boolean }
const KEY_ID = /^[A-Z][A-Z0-9_]*$/

/** Every object entry of a first-party package's dreamteamer.env / vars that states scope or secret. */
function statedEntries(): { module: string; key: string; stated: Stated }[] {
  const out: { module: string; key: string; stated: Stated }[] = []
  for (const m of moduleIds()) {
    const dt = pkgOf(m).dreamteamer ?? {}
    for (const k of ["env", "vars"] as const)
      for (const e of dt[k] ?? [])
        if (typeof e === "object" && (e.scope !== undefined || e.secret !== undefined))
          out.push({
            module: m,
            key: e.name,
            stated: {
              ...(e.scope !== undefined ? { scope: e.scope } : {}),
              ...(e.secret !== undefined ? { secret: e.secret } : {}),
            },
          })
  }
  return out
}

/** Every key record (`env-items/<KEY>.item.yaml`) of every first-party package, with its fields. */
function keyRecords(): { module: string; key: string; fields: Record<string, unknown> }[] {
  const out: { module: string; key: string; fields: Record<string, unknown> }[] = []
  for (const m of moduleIds()) {
    const dir = path.join(MODULES, m, "env-items")
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".item.yaml"))) {
      const key = f.slice(0, -".item.yaml".length)
      if (KEY_ID.test(key))
        out.push({
          module: m,
          key,
          fields: (yaml.load(fs.readFileSync(path.join(dir, f), "utf8")) ?? {}) as Record<string, unknown>,
        })
    }
  }
  return out
}

test("the plan's object entries keep their scope and secret, and every env record of the same key agrees", () => {
  const entries = statedEntries()
  const at = (module: string, key: string) => entries.find(e => e.module === module && e.key === key)?.stated
  assert.deepEqual(at("connectors-google-workspace", "WORK_CALENDARS"), { scope: "workspace" })
  assert.deepEqual(at("perspective", "ASANA_PAT"), { secret: true })
  const records = keyRecords()
  // connectors-macos 0.4.0 ships five key records (cr-modules-020 retired VOICE_MEMOS_STORE and VOICE_MEMOS_VIA_HELPER
  // and added VOICE_MEMOS_PERSONAL_MARKER), recordings four
  assert.ok(records.length >= 9, `the key records of recordings and connectors-macos are found (${records.length})`)
  for (const { module, key, stated } of entries)
    for (const r of records.filter(r => r.key === key)) {
      if (stated.scope !== undefined)
        assert.equal(
          r.fields.scope ?? "user",
          stated.scope,
          `${key}: ${module}'s entry and ${r.module}'s env record disagree on scope`
        )
      if (stated.secret !== undefined && r.fields.secret !== undefined)
        assert.equal(
          r.fields.secret,
          stated.secret,
          `${key}: ${module}'s entry and ${r.module}'s env record disagree on secret`
        )
    }
})

describe("compile and the env records beside the object entries", () => {
  const root = layeredWorkspace(["connectors-google-workspace", "perspective", "connectors-macos", "recordings"])
  const compileHome = tempHome("agree-compile-")
  const compile = () => run(root, ["compile"], spawnEnv(compileHome))
  const itemsOf = (m: string) => path.join(root, "node_modules", "@dreamteamer", m, "env-items")
  const plant = (m: string, key: string, body: string) => {
    fs.mkdirSync(itemsOf(m), { recursive: true })
    fs.writeFileSync(path.join(itemsOf(m), `${key}.item.yaml`), body)
  }
  const unplant = (m: string, key: string) => fs.rmSync(path.join(itemsOf(m), `${key}.item.yaml`), { force: true })
  // a record of the key in another package: connectors-macos ships env-items/ and one setup unit
  const record = (name: string, field: string) =>
    [
      `name: ${name}`,
      `description: ${name}, declared again by another package's env record.`,
      "kind: env-var",
      "needed: optional",
      "needed_by: [skills/importing-voice-memos]",
      field,
      "",
    ].join("\n")
  const WORK_CALENDARS = (scope: string) => record("Work calendars", `scope: ${scope}`)
  const ASANA_PAT = (secret: boolean) => record("Asana token", `secret: ${secret}`)
  const envRows = () => {
    const listed = run(root, ["env", "--json"], spawnEnv(userHome(null)))
    assert.equal(listed.status, 0, listed.stderr)
    return JSON.parse(listed.stdout).rows as {
      key: string
      module: string
      scope: string
      secret: boolean
      item?: string
    }[]
  }
  /** The one refusal line naming `key`, `field` and both declarations. */
  const refusal = (out: string, key: string, field: string, entry: string) => {
    const line = out
      .split("\n")
      .find(l => l.includes(`${key} is declared by`) && l.includes(`another ${field} — they must agree`))
    assert.ok(line, `a refusal of ${key}'s ${field}: ${out}`)
    assert.ok(line.includes(`env/${key}`) && line.includes(entry), `the refusal names both declarations: ${line}`)
  }

  test("compile accepts the packages as they ship, and dt env reads the entries' scope and secret", () => {
    const r = compile()
    assert.equal(r.status, 0, r.stdout + r.stderr)
    const rows = envRows()
    const wc = rows.find(x => x.key === "WORK_CALENDARS")
    assert.equal(wc?.scope, "workspace", JSON.stringify(wc))
    assert.equal(rows.find(x => x.key === "ASANA_PAT")?.secret, true)
    for (const key of ["INBOX_FOLDERS", "TRANSCRIPTION_HOME", "VOICE_MEMOS_INBOX"])
      assert.equal(rows.find(x => x.key === key)?.item, `env/${key}`, `${key}'s row names its env record`)
  })

  test("an env record in another package that agrees with the object entry is accepted; one that differs is refused naming both", () => {
    try {
      plant("connectors-macos", "WORK_CALENDARS", WORK_CALENDARS("workspace"))
      plant("connectors-macos", "ASANA_PAT", ASANA_PAT(true))
      const agreed = compile()
      assert.equal(agreed.status, 0, agreed.stdout + agreed.stderr)
      const rows = envRows()
      const wc = rows.filter(x => x.key === "WORK_CALENDARS")
      assert.ok(
        wc.some(x => x.module === "@dreamteamer/connectors-macos" && x.item === "env/WORK_CALENDARS"),
        JSON.stringify(wc)
      )
      assert.ok(wc.length >= 2 && wc.every(x => x.scope === "workspace"), JSON.stringify(wc))
      const pat = rows.filter(x => x.key === "ASANA_PAT")
      assert.ok(pat.length >= 2 && pat.every(x => x.secret === true), JSON.stringify(pat))

      plant("connectors-macos", "WORK_CALENDARS", WORK_CALENDARS("user"))
      const scoped = compile()
      assert.notEqual(scoped.status, 0, "a record whose scope differs from the entry's is refused")
      refusal(scoped.stdout + scoped.stderr, "WORK_CALENDARS", "scope", "connectors-google-workspace's dreamteamer.env")

      plant("connectors-macos", "WORK_CALENDARS", WORK_CALENDARS("workspace"))
      plant("connectors-macos", "ASANA_PAT", ASANA_PAT(false))
      const secret = compile()
      assert.notEqual(secret.status, 0, "a record whose secret differs from the entry's is refused")
      refusal(secret.stdout + secret.stderr, "ASANA_PAT", "secret", "perspective's dreamteamer.env")
    } finally {
      unplant("connectors-macos", "WORK_CALENDARS")
      unplant("connectors-macos", "ASANA_PAT")
    }
    const back = compile()
    assert.equal(back.status, 0, back.stdout + back.stderr)
  })

  test("the entry stays the declaration: a record of the key in its own package is refused as declared twice", () => {
    try {
      plant(
        "perspective",
        "ASANA_PAT",
        ASANA_PAT(true).replace("skills/importing-voice-memos", "skills/running-retrospectives")
      )
      const twice = compile()
      assert.notEqual(twice.status, 0)
      assert.match(
        twice.stdout + twice.stderr,
        /ASANA_PAT is also in @dreamteamer\/perspective's package\.json dreamteamer\.env — declare it once/
      )
    } finally {
      unplant("perspective", "ASANA_PAT")
    }
    const back = compile()
    assert.equal(back.status, 0, back.stdout + back.stderr)
  })
})
