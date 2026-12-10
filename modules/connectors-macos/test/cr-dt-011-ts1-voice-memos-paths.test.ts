// cr-dt-011 test-stage fix pass, issue "VOICE_MEMOS_INBOX set empty reads ready (falls back to INBOX_FOLDERS) and
// VOICE_MEMOS_STATE set to a path whose folder does not exist reads ready ('set'); neither detail names its key".
// An empty value, and a path whose folder does not exist, never read ready; every detail names its key and never
// the value (the design's revision "no value is ever printed"). Unset, each still falls back to its default.
//
// The unit half reads `inspect` with a stand-in for the one command it runs; the engine half spawns the candidate
// `dt` in a throwaway workspace and HOME under the system temp folder (macOS only: the items are `os: [darwin]`).
// No --allow, no --authorize, no grant, no helper built; the real Voice Memos folder and helper are never touched.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sandbox, cleanupSandboxes, type Sandbox } from "./helpers.ts"
import { inspect } from "../lib/voiceMemosSetup.ts"
import { CSRUTIL, type Run } from "../lib/helper.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

const KEYS = { inbox: "VOICE_MEMOS_INBOX", state: "VOICE_MEMOS_STATE" } as const
const IDS = { inbox: "macos.voice-memos-inbox", state: "macos.voice-memos-state" } as const
const stub: Run = command =>
  command === CSRUTIL
    ? { status: 0, stdout: "System Integrity Protection status: enabled.\n", stderr: "" }
    : { status: 1, stdout: "", stderr: "not signed\n" }

/** The two rows for an environment laid over the sandbox's (a key given as null is taken out). */
function rowsFor(sb: Sandbox, over: Partial<Record<"inbox" | "state", string | null>>) {
  const env: Record<string, string | undefined> = { ...sb.env, PATH: "/usr/bin:/bin" }
  for (const k of ["inbox", "state"] as const)
    if (k in over) over[k] === null ? delete env[KEYS[k]] : (env[KEYS[k]] = over[k] as string)
  const checks = inspect({ root: sb.dir, env }, { platform: "darwin", run: stub }).checks
  return { inbox: checks.find(c => c.id === IDS.inbox), state: checks.find(c => c.id === IDS.state) }
}

describe("cr-dt-011 ts1 voice-memos-paths: the unit's inbox and copy-record rows", () => {
  test("cr-dt-011 ts1 voice-memos-paths: set empty, neither reads ready, and each names its key", () => {
    const sb = sandbox()
    const r = rowsFor(sb, { inbox: "", state: "" })
    for (const k of ["inbox", "state"] as const) {
      assert.ok(r[k], `${IDS[k]} has a row`)
      assert.notEqual(r[k].status, "ready", `${KEYS[k]}= reads ready: ${r[k].detail}`)
      assert.equal(r[k].status, "missing")
      assert.match(r[k].detail, new RegExp(`^${KEYS[k]} is set but empty`))
      assert.match(r[k].fix ?? "", new RegExp(`--input ${KEYS[k]}=`))
    }
  })

  test("cr-dt-011 ts1 voice-memos-paths: a path whose folder does not exist never reads ready, and the value is not printed", () => {
    const sb = sandbox()
    const goneInbox = path.join(sb.dir, "no-such-inbox")
    const goneState = path.join(sb.dir, "no-such-folder", "voice-memos-copied.tsv")
    const r = rowsFor(sb, { inbox: goneInbox, state: goneState })
    for (const k of ["inbox", "state"] as const) {
      assert.equal(r[k].status, "missing", `${KEYS[k]}: ${r[k].detail}`)
      assert.match(r[k].detail, new RegExp(`^${KEYS[k]} names `))
      assert.match(r[k].detail, /does not exist/)
      const shown = JSON.stringify(r[k])
      assert.ok(!shown.includes(sb.dir), `${KEYS[k]}'s row prints the value: ${shown}`)
    }
  })

  test("cr-dt-011 ts1 voice-memos-paths: an existing folder reads ready, and unset falls back, each by its key", () => {
    const sb = sandbox()
    fs.mkdirSync(path.dirname(sb.state), { recursive: true })
    const set = rowsFor(sb, { inbox: sb.inbox, state: sb.state })
    assert.equal(set.inbox.status, "ready")
    assert.equal(set.inbox.detail, "VOICE_MEMOS_INBOX set, and the folder exists")
    assert.equal(set.state.status, "ready", "the copy record is written on the first copy: its folder is enough")
    assert.equal(set.state.detail, "VOICE_MEMOS_STATE set, and its folder exists")
    const unset = rowsFor(sb, { inbox: null, state: null })
    assert.equal(unset.inbox.status, "ready")
    assert.equal(unset.inbox.detail, "VOICE_MEMOS_INBOX unset; falls back to the first INBOX_FOLDERS root")
    assert.equal(unset.state.status, "ready")
    assert.equal(
      unset.state.detail,
      "VOICE_MEMOS_STATE unset; falls back to ~/.local/state/dreamteamer/voice-memos-copied.tsv"
    )
  })

  test("cr-dt-011 ts1 voice-memos-paths: a folder given as the copy record is not a file it can write", () => {
    const sb = sandbox()
    const r = rowsFor(sb, { state: sb.inbox })
    assert.notEqual(r.state.status, "ready")
    assert.match(r.state.detail, /^VOICE_MEMOS_STATE names a folder, not a file/)
  })
})

describe(
  "cr-dt-011 ts1 voice-memos-paths: through the engine, dt get and dt list",
  { skip: process.platform !== "darwin" && "the connector's items are macOS only" },
  () => {
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    const sb = sandbox()
    const bin = path.join(sb.dir, "bin")
    fs.mkdirSync(bin)
    for (const name of ["sqlite3", "launchctl", "codesign"])
      fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    // the process's own VOICE_MEMOS_* keys are taken out: what the items read is the workspace .env alone
    const unset = Object.fromEntries(
      Object.keys(process.env).flatMap(k => (k.startsWith("VOICE_MEMOS_") ? [[k, undefined]] : []))
    )
    const env = {
      ...unset,
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: sb.home,
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    }
    const envFile = path.join(root, ".env")
    const withKeys = (lines: string[]) => {
      const kept = (fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "")
        .split("\n")
        .filter(l => l && !/^VOICE_MEMOS_(INBOX|STATE)=/.test(l))
      fs.writeFileSync(envFile, [...kept, ...lines].join("\n") + "\n")
    }
    const read = () => {
      const listed = run(root, ["list", "env", "--json"], env)
      assert.equal(listed.status, 0, listed.stderr)
      const all = new Map(JSON.parse(listed.stdout).map((i: any) => [i.id, i]))
      return (["inbox", "state"] as const).map(k => {
        const id = `VOICE_MEMOS_${k.toUpperCase()}`
        const got = run(root, ["get", `env/${id}`, "--json"], env)
        assert.equal(got.status, 0, got.stderr)
        return { k, get: JSON.parse(got.stdout), list: all.get(id) as any, out: listed.stdout + got.stdout }
      })
    }

    test("cr-dt-011 ts1 voice-memos-paths: compiled", () => {
      const compiled = run(root, ["compile"], env)
      assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
    })

    test("cr-dt-011 ts1 voice-memos-paths: set empty, and a path whose folder does not exist: neither reads ready, each names its key", () => {
      const gone = path.join(sb.dir, "no-such-folder")
      for (const [lines, value] of [
        [["VOICE_MEMOS_INBOX=", "VOICE_MEMOS_STATE="], null],
        [[`VOICE_MEMOS_INBOX=${gone}`, `VOICE_MEMOS_STATE=${path.join(gone, "copied.tsv")}`], gone],
      ] as const) {
        withKeys([...lines])
        for (const { k, get, list, out } of read())
          for (const [verb, it] of [
            ["dt get", get],
            ["dt list", list],
          ] as const) {
            assert.ok(it, `${verb} lists ${k}`)
            // cr-dt-012 D4: an empty value is unset in its layer; an empty key may read ready only on its stated
            // fallback (the first INBOX_FOLDERS root, the default state file), never as a set path
            const unsetFallback = value === null && new RegExp(`${KEYS[k]} unset; falls back`).test(it.detail)
            if (!unsetFallback)
              assert.notEqual(it.state, "ready", `${verb} reads ${k} ready (${it.detail}) for ${lines.join(" ")}`)
            assert.match(it.detail, new RegExp(KEYS[k]), `${verb}'s detail does not name ${KEYS[k]}: ${it.detail}`)
            if (value) assert.ok(!out.includes(value), `the value is printed:\n${out}`)
          }
      }
    })

    test("cr-dt-011 ts1 voice-memos-paths: an existing folder reads ready on both verbs", () => {
      fs.mkdirSync(path.dirname(sb.state), { recursive: true })
      withKeys([`VOICE_MEMOS_INBOX=${sb.inbox}`, `VOICE_MEMOS_STATE=${sb.state}`])
      for (const { k, get, list } of read()) {
        assert.equal(get.state, "ready", `${k}: ${get.detail}`)
        assert.equal(list.state, "ready", `${k}: ${list.detail}`)
      }
    })
  }
)
