// CONNECTORS-MACOS 0.4.0: the copy engine and its one list (spec section 9; acceptance lines 6, 7, 8, 10, 14, and
// the readers of lines 16 and 21).
//
// Every run is on a temporary home with a synthetic store; the helper is the logic variant, started by the
// stand-in launcher (test/launchers.ts) directly, never through launchd (launcher.test.ts does that, with a test
// label). A run that must die at a point of 9.3, or race another, runs in a child process (run-copy-child.ts).
// Filing into the inbox is Task 3's: here "exactly one copy" is one item in the spool and one line in the list.
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  MODULE,
  MEMOS,
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  buildLogicVariant,
  syntheticStore,
  storeOf,
  cOf,
  addMemo,
  setMemo,
  ageMemo,
  workspaceIn,
  census,
  type Sandbox,
  type SyntheticMemo,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import { runCopy, removeCopies, seedFromLegacy, type RunNote } from "../lib/voiceMemos/engine.ts"
import { acquire, HEARTBEAT_MS, STALE_MS } from "../lib/voiceMemos/lock.ts"
import { isPersonal } from "../lib/voiceMemos/personal.ts"
import { workspaceKey, workspaceFiles, layout, home, homeMismatch } from "../lib/voiceMemos/paths.ts"
import { readHardwareId, machineState, ensureMachineId } from "../lib/voiceMemos/machine.ts"
import { afinfoDuration, printDisabled, ioregPlatformUUID } from "../lib/voiceMemos/parse.ts"
import { errorLine } from "../lib/voiceMemos/errors.ts"
import { mac, sink as fakeSink, launcherOf, spool as fakeSpool, type Mac } from "./fakeMac.ts"
import { main as step } from "../bin/voice-memos-step.ts"

after(cleanupSandboxes)

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHILD = path.join(HERE, "run-copy-child.ts")

interface Bench {
  sb: Sandbox
  ws: string
  key: string
  files: ReturnType<typeof workspaceFiles>
}
/** A temporary home with the synthetic store, a workspace, and intake started (an empty baseline) unless told not to. */
function bench(memos: SyntheticMemo[] = MEMOS, { baseline = true } = {}): Bench {
  const sb = sandbox()
  syntheticStore(sb.home, memos)
  const ws = workspaceIn(sb)
  const key = workspaceKey(ws)
  const files = workspaceFiles(key, sb.home)
  if (baseline) {
    fs.mkdirSync(files.dir, { recursive: true })
    fs.writeFileSync(files.baseline, "")
  }
  return { sb, ws, key, files }
}

/** One run in this process, the logic variant behind the stand-in launcher. */
async function run(b: Bench, extra: Partial<Parameters<typeof runCopy>[0]> = {}) {
  const launcher = directLauncher({ program: buildLogicVariant(), home: b.sb.home, env: sandboxed(b.sb.env) })
  const note = await runCopy({
    workspace: b.ws,
    role: "step",
    home: b.sb.home,
    env: b.sb.env,
    launcher,
    ...extra,
  })
  return { note, launcher }
}

/** One run in a child process; resolves with its note, or null when it died (killAt). */
function child(
  b: Bench,
  options: Record<string, unknown> = {}
): Promise<{ note: RunNote | null; signal: string | null }> {
  const payload = {
    mode: "run",
    home: b.sb.home,
    workspace: b.ws,
    role: "step",
    program: buildLogicVariant(),
    env: sandboxed(b.sb.env),
    ...options,
  }
  return new Promise(resolve => {
    const p = spawn(process.execPath, [CHILD, JSON.stringify(payload)], {
      env: sandboxed(b.sb.env),
      stdio: ["ignore", "pipe", "inherit"],
    })
    let out = ""
    p.stdout.on("data", d => (out += d))
    p.on("exit", (_code, signal) => {
      const line = out.trim().split("\n").filter(Boolean).at(-1)
      resolve({ note: line ? JSON.parse(line) : null, signal })
    })
  })
}

const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [])
const copiedIds = (b: Bench) => lines(b.files.copied).map(l => l.split("\t")[0])
const spool = (b: Bench) => (fs.existsSync(b.files.spool) ? fs.readdirSync(b.files.spool).sort() : [])
const spooledIds = (b: Bench) =>
  spool(b)
    .filter(f => f.endsWith(".json"))
    .map(f => f.slice(0, -5))
    .sort()
/** Every file under C whose bytes hold `needle`, by path relative to C. */
function holding(c: string, needle: string): string[] {
  return census(c)
    .filter(p => !p.endsWith("/"))
    .filter(p => {
      try {
        return fs.readFileSync(path.join(c, p)).includes(Buffer.from(needle))
      } catch {
        return false
      }
    })
}

// ── the run itself ──────────────────────────────────────────────────────────────────────────────────

describe("the copy engine: one run", { skip: macOnly }, () => {
  test("line 6: a run spools each settled memo whole, then lists it, and a second run copies nothing again", async () => {
    const b = bench()
    const { note } = await run(b)
    assert.equal(note.outcome, "ok", JSON.stringify(note))
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-QTA", "M-TWO"])
    assert.deepEqual(spool(b), ["M-ONE.json", "M-ONE.m4a", "M-QTA.json", "M-QTA.qta", "M-TWO.json", "M-TWO.m4a"])
    assert.deepEqual(
      [note.counts.copied, note.counts.personal, note.counts.unsettled, note.counts.absent, note.counts.in_spool],
      [3, 2, 2, 1, 3]
    )
    for (const line of lines(b.files.copied)) assert.match(line, /^[A-Z-]+\t\d{4}-\d{2}-\d{2}\t[0-9a-f]{64}$/)
    // the copy is the store's bytes; the sidecar names what the filing needs
    const store = storeOf(b.sb.home)
    assert.ok(
      fs.readFileSync(path.join(b.files.spool, "M-ONE.m4a")).equals(fs.readFileSync(path.join(store, "M-ONE.m4a")))
    )
    const side = JSON.parse(fs.readFileSync(path.join(b.files.spool, "M-ONE.json"), "utf8"))
    assert.equal(side.id, "M-ONE")
    assert.equal(side.length, "checked")
    assert.equal(side.duration, 3)
    // C holds nothing of the helper's after the run: no result, no export, no database copy
    const c = cOf(b.sb.home)
    for (const d of ["run", "export", "tmp"]) assert.deepEqual(fs.readdirSync(path.join(c, d)), [], d)
    const again = await run(b)
    assert.equal(again.note.counts.copied, 0)
    assert.equal(again.note.counts.already, 3)
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-QTA", "M-TWO"])
    assert.deepEqual(
      again.launcher.calls.map(c => c.verb),
      ["list"],
      "a run with nothing to copy exported something"
    )
  })

  test("line 6: the first run here writes the baseline from the list and copies none of it; a memo after it is copied", async () => {
    const b = bench(MEMOS, { baseline: false })
    const first = await run(b)
    assert.equal(first.note.outcome, "ok")
    assert.equal(first.note.counts.copied, 0)
    // the settled ids of the folder, personal ones included; the personal ones are counted personal, not before intake
    assert.deepEqual(
      lines(b.files.baseline).sort(),
      ['#scopes ["Meetings"]', "M-ONE", "M-PERSONAL", "M-PERSONAL-LOWER", "M-QTA", "M-TWO"],
      "the baseline is the settled ids, under the scope it was taken in (amendment A, 23.4)"
    )
    assert.equal(first.note.counts.before_intake, 3)
    assert.equal(first.note.counts.personal, 2)
    addMemo(b.sb.home, { id: "M-AFTER", folder: 1, title: "after intake" })
    const second = await run(b)
    assert.deepEqual(copiedIds(b), ["M-AFTER"])
    // a person's --since takes the baseline's ids started on or after that day
    const since = await run(b, { since: new Date(Date.now() - 86400_000).toISOString().slice(0, 10) })
    assert.equal(since.note.counts.copied, 3)
    assert.deepEqual(copiedIds(b).sort(), ["M-AFTER", "M-ONE", "M-QTA", "M-TWO"])
    assert.equal(second.note.counts.copied, 1)
  })

  test("a dry run lists and counts, and writes nothing but its note", async () => {
    const b = bench()
    const { note, launcher } = await run(b, { dryRun: true })
    assert.equal(note.outcome, "ok")
    assert.equal(note.dry_run, true)
    assert.equal(note.counts.copied, 3, "a dry run counts what it would copy")
    assert.deepEqual(
      launcher.calls.map(c => c.verb),
      ["list"]
    )
    assert.deepEqual(spool(b), [])
    assert.deepEqual(copiedIds(b), [])
    assert.ok(fs.existsSync(b.files.lastRun))
  })

  test("line 9: a folder name the helper would refuse (a control character, or over 255 characters) stops before the lock and before any helper starts", async () => {
    const b = bench()
    for (const folder of ["Meetings\u0007", "Meet\nings", "x".repeat(256)]) {
      const { note, launcher } = await run(b, { folder })
      assert.equal(note.outcome, "bad-folder", JSON.stringify(folder))
      assert.deepEqual(launcher.calls, [])
    }
    assert.equal(fs.existsSync(layout(b.sb.home).lock), false)
  })

  test("line 9: no prefix rule: Personal, Meetings Northwind and every folder (*) are each read, each with its own helper arguments", async () => {
    const want: [string, string[], string[]][] = [
      ["Personal", ["--folder", "Personal"], ["P-ONE"]],
      ["Meetings Northwind", ["--folder", "Meetings Northwind"], ["N-ONE"]],
      ["*", ["--all-folders"], ["M-ONE", "M-QTA", "M-TWO", "N-ONE", "P-ONE", "X-ONE", "Z-NOFOLDER"]],
    ]
    for (const [folder, args, ids] of want) {
      const b = bench()
      const { note, launcher } = await run(b, { folder })
      assert.equal(note.outcome, "ok", folder)
      // the list, then the export: each with the folder's arguments first
      assert.deepEqual(
        launcher.calls.map(c => [c.verb, c.args.slice(0, args.length)]),
        [
          ["list", args],
          ["export", args],
        ]
      )
      assert.deepEqual(spooledIds(b), ids, folder)
      assert.equal(note.folder, folder)
    }
  })

  test("a folder that does not exist is no-folder, and an empty marker is refused", async () => {
    const b = bench()
    const { note } = await run(b, { folder: "Meetings Elsewhere" })
    assert.equal(note.outcome, "no-folder")
    await assert.rejects(run(b, { marker: "  " }), /marker/)
  })
})

// ── line 6: kills, races, a stale lock, one writer, a handover ────────────────────────────────────────

describe("line 6: every memo is copied exactly once", { skip: macOnly }, () => {
  for (const point of ["sidecar", "audio", "before-append"]) {
    test(`line 6: (a) a run killed after the point "${point}" is followed by a run that leaves exactly one copy`, async () => {
      const b = bench([{ id: "M-ONE", folder: 1, title: "one" }])
      const killed = await child(b, { killAt: point })
      assert.equal(killed.signal, "SIGKILL", "the run was not killed at its point")
      const next = await child(b)
      assert.equal(next.note?.outcome, "ok", JSON.stringify(next.note))
      assert.deepEqual(copiedIds(b), ["M-ONE"])
      assert.deepEqual(spool(b), ["M-ONE.json", "M-ONE.m4a"])
      // the lock of the killed run was taken over: its pid is dead
      assert.ok(!fs.existsSync(layout(b.sb.home).lock))
    })
  }

  test("line 6: (a) a power cut mid-line in the append: the torn line is cut away and the memo listed once", async () => {
    const b = bench([{ id: "M-ONE", folder: 1, title: "one" }])
    const killed = await child(b, { killAt: "before-append" })
    assert.equal(killed.signal, "SIGKILL")
    // what a kill inside the write leaves: half a line, no newline
    fs.appendFileSync(b.files.copied, "M-O")
    const next = await child(b)
    assert.equal(next.note?.outcome, "ok")
    assert.deepEqual(lines(b.files.copied).length, 1)
    assert.deepEqual(copiedIds(b), ["M-ONE"])
    assert.ok(fs.readFileSync(b.files.copied, "utf8").endsWith("\n"))
  })

  test("line 6: (a) audio left without its sidecar, or a sidecar without its audio, is removed and copied again", async () => {
    const b = bench([
      { id: "M-ONE", folder: 1, title: "one" },
      { id: "M-TWO", folder: 1, title: "two" },
    ])
    fs.mkdirSync(b.files.spool, { recursive: true })
    fs.writeFileSync(path.join(b.files.spool, "M-ONE.m4a"), "half")
    fs.writeFileSync(path.join(b.files.spool, "M-TWO.json"), "{}")
    fs.writeFileSync(path.join(b.files.spool, "M-TWO.m4a.part"), "half")
    const { note } = await run(b)
    assert.equal(note.outcome, "ok")
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-TWO"])
    assert.deepEqual(spool(b), ["M-ONE.json", "M-ONE.m4a", "M-TWO.json", "M-TWO.m4a"])
    assert.ok(fs.statSync(path.join(b.files.spool, "M-ONE.m4a")).size > 100, "the half copy was kept")
  })

  test("line 6: (b) two runs started together: one copies, one is busy", async () => {
    const b = bench([{ id: "M-ONE", folder: 1, title: "one" }])
    const [x, y] = await Promise.all([child(b, { role: "tick", waitMs: 0 }), child(b, { role: "tick", waitMs: 0 })])
    const outcomes = [x.note?.outcome, y.note?.outcome].sort()
    assert.deepEqual(outcomes, ["busy", "ok"])
    assert.deepEqual(copiedIds(b), ["M-ONE"])
    assert.deepEqual(spool(b), ["M-ONE.json", "M-ONE.m4a"])
  })

  test("line 6: (d) a step and a tick at the same instant: one copy", async () => {
    const b = bench([
      { id: "M-ONE", folder: 1, title: "one" },
      { id: "M-TWO", folder: 1, title: "two" },
    ])
    const [s, t] = await Promise.all([child(b, { role: "step" }), child(b, { role: "tick", waitMs: 0 })])
    assert.ok([s.note?.outcome, t.note?.outcome].includes("ok"))
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-TWO"])
    assert.deepEqual(lines(b.files.copied).length, 2)
    assert.deepEqual(spool(b).length, 4)
  })

  test("line 6: (e) engine.ts is the only file of the package that writes copied.tsv", () => {
    const files: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|mts|js|mjs|cjs|sh)$/.test(e.name) || !e.name.includes(".")) files.push(p)
      }
    }
    for (const d of ["lib", "bin"]) walk(path.join(MODULE, d))
    const naming = files.filter(f => /copied\.tsv|files\.copied\b/.test(fs.readFileSync(f, "utf8")))
    const rel = naming.map(f => path.relative(MODULE, f)).sort()
    // paths.ts names the file; engine.ts alone touches it (R1's shell tool, which kept its own list, is retired)
    assert.deepEqual(rel, ["lib/voiceMemos/engine.ts", "lib/voiceMemos/paths.ts"])
    const paths = fs.readFileSync(path.join(MODULE, "lib/voiceMemos/paths.ts"), "utf8")
    assert.doesNotMatch(paths, /writeFile|appendFile|openSync|renameSync|truncate/, "paths.ts writes a file")
    // inside engine.ts, every write of the list is one of the list's three operations
    const engine = fs.readFileSync(path.join(MODULE, "lib/voiceMemos/engine.ts"), "utf8")
    const uses = engine.split("\n").filter(l => /files\.copied\b/.test(l))
    assert.ok(uses.length >= 1)
    for (const l of uses)
      assert.match(l, /new CopiedList\(|copiedOf\(/, `the list's path is used outside CopiedList: ${l.trim()}`)
    const body = engine.slice(engine.indexOf("class CopiedList {"), engine.indexOf("// end CopiedList"))
    assert.deepEqual(
      [...body.matchAll(/^\s{2}(\w+)\(/gm)]
        .map(m => m[1])
        .filter(n => n !== "constructor")
        .sort(),
      ["append", "ids", "lines", "rewriteWithout", "seed"]
    )
  })

  test("line 6: (f) intake handed from one fake Mac to another: the second copies none the first copied, and counts the rest before intake", async () => {
    // two homes, one store: the second home's store is the first's (a link to the same folder)
    const a = bench([{ id: "M-OLD", folder: 1, title: "old" }], { baseline: false })
    await run(a) // Mac A's first run: its baseline
    addMemo(a.sb.home, { id: "M-FILED", folder: 1, title: "filed on A" })
    addMemo(a.sb.home, { id: "M-UNFILED", folder: 1, title: "copied by nobody", started: 30 })
    // A copies M-FILED (M-UNFILED is still settling on A's run)
    ageMemo(a.sb.home, "M-UNFILED.m4a", 10)
    await run(a)
    assert.deepEqual(copiedIds(a), ["M-FILED"])
    ageMemo(a.sb.home, "M-UNFILED.m4a", 600)
    // Mac B: another home whose store is the same folder
    const sbB = sandbox()
    fs.mkdirSync(path.dirname(storeOf(sbB.home)), { recursive: true })
    fs.symlinkSync(storeOf(a.sb.home), storeOf(sbB.home))
    fs.mkdirSync(path.join(sbB.home, "Library", "Application Support"), { recursive: true })
    const wsB = workspaceIn(sbB)
    const bB: Bench = { sb: sbB, ws: wsB, key: workspaceKey(wsB), files: workspaceFiles(workspaceKey(wsB), sbB.home) }
    const handover = new Date().toISOString()
    const first = await run(bB) // intake starts on B: its baseline
    assert.equal(first.note.counts.copied, 0, "the new holder copied again what the old one had")
    assert.deepEqual(copiedIds(bB), [])
    assert.equal(first.note.counts.before_intake, 3, "M-OLD, M-FILED and M-UNFILED are in B's baseline, unlisted")
    // memos started before the previous holder's `until` are left out of the count: that Mac may have filed them
    const told = await run(bB, { previousUntil: handover })
    assert.equal(told.note.counts.before_intake, 0)
    addMemo(a.sb.home, { id: "M-NEW", folder: 1, title: "after the handover" })
    await run(bB)
    assert.deepEqual(copiedIds(bB), ["M-NEW"])
  })
})

describe(
  "line 6: (c) the lock: proved live by its holder, taken over when stale, never released for another",
  { skip: macOnly },
  () => {
    // A child that holds the lock: `ready` resolves on its "held" line, so a test's clock starts when the child has
    // the lock, not when it was spawned (a child slow to start on a loaded Mac does not fail the test); `done` on exit.
    const hold = (
      home: string,
      key: string,
      holdMs: number,
      lockOptions: Record<string, unknown> = {},
      startDelayMs = 0
    ) => {
      let ready!: (said: { held: boolean; pid: number }) => void
      const readyP = new Promise<{ held: boolean; pid: number }>(r => (ready = r))
      const done = new Promise<{ held: boolean; released?: boolean; pid: number }>(resolve => {
        const p = spawn(
          process.execPath,
          [CHILD, JSON.stringify({ mode: "hold", home, key, role: "step", holdMs, lockOptions, startDelayMs })],
          {
            stdio: ["ignore", "pipe", "inherit"],
          }
        )
        let out = ""
        p.stdout.on("data", d => {
          out += d
          const first = out.split("\n")[0]
          if (out.includes("\n")) ready(JSON.parse(first))
        })
        p.on("exit", () => {
          const said = out
            .trim()
            .split("\n")
            .filter(Boolean)
            .map(l => JSON.parse(l))
          ready({ held: false, pid: p.pid ?? 0, ...said[0] })
          resolve(Object.assign({}, ...said))
        })
      })
      return { ready: readyP, done }
    }
    const until = (ms: number) => new Promise(r => setTimeout(r, ms))

    test("line 6: (c) the constants are a 30-second heartbeat and a 3-minute staleness", () => {
      assert.equal(HEARTBEAT_MS, 30_000)
      assert.equal(STALE_MS, 180_000)
    })

    test("line 6: (c) a live holder keeps the lock past the stale age by its heartbeat, whatever its command line", async () => {
      const sb = sandbox()
      // scaled: a heartbeat every 100 ms, stale after 600 ms. Each child starts 1 s late (as on a loaded Mac), and
      // every clock below starts at its "held" line, so the result does not depend on how fast a child starts.
      const scaled = { heartbeatMs: 100, staleMs: 600 }
      const holder = hold(sb.home, "k1", 4000, scaled, 1000)
      assert.equal((await holder.ready).held, true)
      for (let i = 0; i < 6; i++) {
        await until(300) // 1.8 s in all: three times the stale age
        assert.equal(await acquire("tick", "k2", { waitMs: 0, home: sb.home, ...scaled }), null, `taken at ${i}`)
      }
      const h = await holder.done
      assert.deepEqual([h.held, h.released], [true, true])
      // the control: the same holder without its heartbeat loses the lock once it is older than the stale age
      const silent = hold(sb.home, "k1", 4000, { heartbeatMs: 0, staleMs: 600 }, 1000)
      assert.equal((await silent.ready).held, true)
      await until(900)
      const taker = await acquire("tick", "k2", { waitMs: 0, home: sb.home, ...scaled })
      assert.ok(taker, "a lock with no heartbeat for longer than the stale age was not taken over")
      const s = await silent.done
      assert.equal(s.released, false, "the holder whose lock was taken over removed its successor's")
      assert.ok(fs.existsSync(layout(sb.home).lock), "the successor's lock is gone")
      assert.equal(taker.release(), true)
      assert.ok(!fs.existsSync(layout(sb.home).lock))
    })

    test("line 6: (c) a lock naming a dead pid is taken over at once; a racer that loses the mkdir sees a live lock", async () => {
      const sb = sandbox()
      const first = await acquire("step", "k1", { waitMs: 0, home: sb.home })
      assert.ok(first)
      // its owner.json rewritten to name a pid that no longer runs
      const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], {
        encoding: "utf8",
      })
      const owner = path.join(layout(sb.home).lock, "owner.json")
      const o = JSON.parse(fs.readFileSync(owner, "utf8"))
      fs.writeFileSync(owner, JSON.stringify({ ...o, pid: Number(dead.stdout) }))
      const [x, y] = await Promise.all([
        acquire("tick", "k2", { waitMs: 0, home: sb.home }),
        acquire("tick", "k3", { waitMs: 0, home: sb.home }),
      ])
      assert.equal([x, y].filter(Boolean).length, 1, "two racers both took a stale lock")
      assert.equal(first.release(), false, "a holder released a lock that is not its own")
      ;(x ?? y)!.release()
      assert.deepEqual(
        fs.readdirSync(path.join(layout(sb.home).state)).filter(n => n.startsWith("lock")),
        [],
        "a stale lock's folder was left behind"
      )
    })

    test("line 6: (c) a step waits for a live lock and then says busy; a tick does not wait", async () => {
      const sb = sandbox()
      const held = await acquire("step", "k1", { waitMs: 0, home: sb.home })
      assert.ok(held)
      const t0 = Date.now()
      assert.equal(await acquire("tick", "k2", { waitMs: 0, home: sb.home }), null)
      assert.ok(Date.now() - t0 < 500)
      const t1 = Date.now()
      assert.equal(await acquire("step", "k2", { waitMs: 1500, home: sb.home, pollMs: 100 }), null)
      assert.ok(Date.now() - t1 >= 1400, "the step did not wait")
      held.release()
    })
  }
)

// ── removeCopies and seedFromLegacy ─────────────────────────────────────────────────────────────────

describe("line 6: the two together-removals and the seed from 0.2.0", { skip: macOnly }, () => {
  test("line 6: removeCopies rewrites the list without the ids, then removes the copies; killed between, recovery lists the whole copy again", async () => {
    const b = bench([
      { id: "M-ONE", folder: 1, title: "one" },
      { id: "M-TWO", folder: 1, title: "two" },
    ])
    await run(b)
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-TWO"])
    // killed between the rewrite and the removal (a child that dies at the point)
    const script = `
      import { acquire } from ${JSON.stringify(path.join(MODULE, "lib/voiceMemos/lock.ts"))}
      import { removeCopies } from ${JSON.stringify(path.join(MODULE, "lib/voiceMemos/engine.ts"))}
      const lock = await acquire("manual", ${JSON.stringify(b.key)}, { waitMs: 0, home: ${JSON.stringify(b.sb.home)} })
      removeCopies(${JSON.stringify(b.key)}, ["M-ONE"], lock, p => { if (p === "rewritten") process.kill(process.pid, "SIGKILL") })
    `
    const k = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
      env: sandboxed(b.sb.env),
    })
    assert.equal(k.signal, "SIGKILL", k.stderr)
    assert.deepEqual(copiedIds(b), ["M-TWO"], "the list was not rewritten first")
    assert.ok(spool(b).includes("M-ONE.m4a"), "the copy went before the list")
    // the next run re-lists the whole copy whose line is gone
    await run(b)
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-TWO"])
    assert.deepEqual(spool(b).length, 4)
    // and run to the end it takes both out together
    const lock = await acquire("manual", b.key, { waitMs: 0, home: b.sb.home })
    assert.ok(lock)
    assert.equal(removeCopies(b.key, ["M-ONE"], lock), 1)
    lock.release()
    assert.deepEqual(copiedIds(b), ["M-TWO"])
    assert.deepEqual(spool(b), ["M-TWO.json", "M-TWO.m4a"])
    // without the live lock it refuses
    await assert.rejects(async () => removeCopies(b.key, ["M-TWO"], lock), /lock/)
  })

  test("line 6: seedFromLegacy takes 0.2.0's ids and days, never its file names, and those memos are not copied", async () => {
    const b = bench([
      { id: "M-ONE", folder: 1, title: "one" },
      { id: "M-TWO", folder: 1, title: "two" },
    ])
    const legacy = path.join(b.sb.dir, "voice-memos-copied.tsv")
    fs.writeFileSync(legacy, "M-ONE\t2026-11-30\t2026-11-30 0930 one.m4a\nnot a line\n")
    assert.deepEqual(seedFromLegacy(b.key, legacy, b.sb.home), { seeded: 1, skipped: 1 })
    assert.deepEqual(lines(b.files.copied), ["M-ONE\t2026-11-30\t-"])
    assert.equal(seedFromLegacy(b.key, legacy, b.sb.home).seeded, 0, "seeding twice adds the id twice")
    await run(b)
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "M-TWO"])
    assert.deepEqual(spooledIds(b), ["M-TWO"])
  })
})

// ── line 7: not whole, not copied ───────────────────────────────────────────────────────────────────

describe("line 7: a memo that is not whole is not counted as copied (the copy-time half)", { skip: macOnly }, () => {
  test("line 7: a memo changed 10 s ago, or with ZDURATION 0, is neither exported nor listed; settled, the next run copies it", async () => {
    const b = bench([
      { id: "M-FRESH", folder: 1, title: "fresh", changed: 10 },
      { id: "M-RECORDING", folder: 1, title: "recording", duration: 0 },
    ])
    const { note, launcher } = await run(b)
    assert.equal(note.counts.unsettled, 2)
    assert.deepEqual(copiedIds(b), [])
    assert.deepEqual(
      launcher.calls.map(c => c.verb),
      ["list"]
    )
    assert.ok(note.settle_at, "the earliest instant one of them settles is not noted")
    const tick = JSON.parse(fs.readFileSync(b.files.tick, "utf8"))
    assert.equal(tick.settle_at, note.settle_at)
    ageMemo(b.sb.home, "M-FRESH.m4a", 600)
    setMemo(b.sb.home, "M-RECORDING", "ZDURATION", 3)
    ageMemo(b.sb.home, "M-RECORDING.m4a", 600)
    await run(b)
    assert.deepEqual(copiedIds(b).sort(), ["M-FRESH", "M-RECORDING"])
  })

  test("line 7: a copy whose afinfo length differs by 5 s is not spooled, and is tried again only after 30 minutes", async () => {
    // the store says 8 s; the audio is 3 s
    const b = bench([{ id: "M-SHORT", folder: 1, title: "short", duration: 8 }])
    const t0 = Date.now()
    const first = await run(b, { now: () => t0 })
    assert.equal(first.note.counts.disagreed, 1)
    assert.deepEqual(copiedIds(b), [])
    assert.deepEqual(spool(b), [])
    assert.deepEqual(fs.readdirSync(path.join(cOf(b.sb.home), "export")), [])
    const retry = JSON.parse(fs.readFileSync(b.files.retry, "utf8"))
    assert.equal(retry["M-SHORT"], new Date(t0 + 30 * 60_000).toISOString())
    const early = await run(b, { now: () => t0 + 29 * 60_000 })
    assert.deepEqual(
      early.launcher.calls.map(c => c.verb),
      ["list"],
      "retried before its time"
    )
    setMemo(b.sb.home, "M-SHORT", "ZDURATION", 3)
    const late = await run(b, { now: () => t0 + 31 * 60_000 })
    assert.deepEqual(
      late.launcher.calls.map(c => c.verb),
      ["list", "export"]
    )
    assert.deepEqual(copiedIds(b), ["M-SHORT"])
    assert.deepEqual(JSON.parse(fs.readFileSync(b.files.retry, "utf8")), {}, "a copied memo stays in retry.json")
  })

  test("line 7: a copy whose bytes are not the sha256 the helper answered is not spooled", async () => {
    const b = bench([{ id: "M-ONE", folder: 1, title: "one" }])
    const inner = directLauncher({ program: buildLogicVariant(), home: b.sb.home, env: sandboxed(b.sb.env) })
    const tampering = (async (verb, job, args) => {
      const r = await inner(verb, job, args)
      if (verb === "export") fs.appendFileSync(path.join(cOf(b.sb.home), "export", job, "M-ONE.m4a"), "tampered")
      return r
    }) as typeof inner
    const note = await runCopy({ workspace: b.ws, role: "step", home: b.sb.home, env: b.sb.env, launcher: tampering })
    assert.equal(note.counts.disagreed, 1)
    assert.deepEqual(copiedIds(b), [])
  })
})

// ── line 8: the personal marker ─────────────────────────────────────────────────────────────────────

describe("line 8: a personal memo is never exported, spooled or listed", { skip: macOnly }, () => {
  test("line 8: the marker after NFC, leading spaces and format characters, in any case", () => {
    for (const title of ["Personal call", "personal call", " Personal call", "PERSONAL", "​Personal", "\tpersonal"])
      assert.ok(isPersonal(title, "Personal"), JSON.stringify(title))
    assert.ok(isPersonal("Privé call", "Privé"), "a decomposed spelling")
    assert.ok(isPersonal("privé", "PRIVÉ"))
    assert.ok(isPersonal("STRASSE talk", "straße"), "default case folding (ß)")
    for (const title of ["Meeting about personal", "Persona", "", "New Recording"])
      assert.ok(!isPersonal(title, "Personal"), JSON.stringify(title))
    assert.throws(() => isPersonal("x", ""), /marker/)
  })

  test("line 8: the dotless ı (U+0131) folds to itself, as default case folding has it: never to I or i", () => {
    assert.ok(!isPersonal("ISTANBUL trip", "\u0131stanbul"), "ı matched I")
    assert.ok(!isPersonal("istanbul trip", "\u0131stanbul"), "ı matched i")
    assert.ok(isPersonal("\u0131stanbul trip", "\u0131STANBUL"), "ı did not match itself")
    assert.ok(!isPersonal("\u0131stanbul trip", "Istanbul"), "I matched ı")
    assert.ok(isPersonal("ISTANBUL trip", "Istanbul"))
    assert.ok(isPersonal("STRASSE talk", "straße"), "ß still folds to ss")
    assert.ok(isPersonal("\u0130stanbul", "\u0130STANBUL"), "İ folds to itself's folding")
  })

  test("line 8: at every point of a run, no personal memo is in the export folder, the spool or the list; renamed, it is copied", async () => {
    const personal = [
      { id: "P-A", folder: 1, title: "Personal call" },
      { id: "P-B", folder: 1, title: "personal call" },
      { id: "P-C", folder: 1, title: " Personal call" },
      { id: "P-D", folder: 1, title: "PERSONAL" },
      { id: "P-E", folder: 1, title: "​Personal note" },
    ]
    const b = bench([{ id: "M-ONE", folder: 1, title: "work call" }, ...personal])
    const c = cOf(b.sb.home)
    const points: string[] = []
    const check = (point: string) => {
      points.push(point)
      for (const p of personal) {
        for (const f of census(c)) assert.ok(!f.includes(p.id) || f.startsWith("run/"), `${p.id} in ${f} at ${point}`)
        assert.ok(!copiedIds(b).includes(p.id), `${p.id} listed at ${point}`)
      }
    }
    const { note } = await run(b, { at: check })
    check("end")
    assert.ok(points.includes("exported") && points.includes("audio") && points.includes("appended"), points.join(","))
    assert.equal(note.counts.personal, 5)
    assert.deepEqual(copiedIds(b), ["M-ONE"])
    // with a marker of its own, decomposed in the title
    const b2 = bench([{ id: "P-F", folder: 1, title: "Privé dinner" }])
    const n2 = await run(b2, { marker: "Privé" })
    assert.equal(n2.note.counts.personal, 1)
    assert.deepEqual(copiedIds(b2), [])
    // renamed: the person's word for that memo
    setMemo(b.sb.home, "P-A", "ZENCRYPTEDTITLE", "call with the board")
    await run(b)
    assert.deepEqual(copiedIds(b).sort(), ["M-ONE", "P-A"])
  })
})

// ── line 10: titles ─────────────────────────────────────────────────────────────────────────────────

describe("line 10: no title anywhere but a spool sidecar", { skip: macOnly }, () => {
  const MARK = "zqx title marker 7731"
  test("line 10: after a full cycle, only the spool sidecar under C holds the title, and no output does", async () => {
    const b = bench([{ id: "M-OLD", folder: 1, title: `${MARK} old` }], { baseline: false })
    const notes: RunNote[] = []
    notes.push((await run(b)).note) // baseline
    addMemo(b.sb.home, { id: "M-T", folder: 1, title: `${MARK} new` })
    addMemo(b.sb.home, { id: "M-P", folder: 1, title: `Personal ${MARK}` })
    addMemo(b.sb.home, { id: "M-U", folder: 1, title: `${MARK} settling`, changed: 5 })
    notes.push((await run(b)).note)
    notes.push((await run(b, { dryRun: true })).note)
    assert.deepEqual(holding(cOf(b.sb.home), MARK), [`spool/${b.key}/M-T.json`])
    for (const n of notes) assert.ok(!JSON.stringify(n).includes(MARK), "a run's note holds a title")
  })

  test("line 10: a run killed between list and the removal of its result leaves no title once the next run starts", async () => {
    const b = bench([{ id: "M-T", folder: 1, title: `${MARK} killed` }])
    const killed = await child(b, { killAt: "listed" })
    assert.equal(killed.signal, "SIGKILL")
    assert.deepEqual(holding(cOf(b.sb.home), MARK), [], "the killed run left the list's titles")
    // a dead run's result still in run/ (killed inside the launcher, before it removed the file)
    const c = cOf(b.sb.home)
    fs.writeFileSync(path.join(c, "run", "dead-1.json"), JSON.stringify({ memos: [{ title: `${MARK} dead` }] }))
    fs.mkdirSync(path.join(c, "tmp", "dead-1"), { recursive: true })
    fs.writeFileSync(path.join(c, "tmp", "dead-1", "CloudRecordings.db"), `${MARK} db`)
    const next = await child(b, { killAt: "listed" })
    assert.equal(next.signal, "SIGKILL")
    assert.deepEqual(holding(c, MARK), [], "recovery left a dead run's titles")
  })
})

// ── line 14: the refused read is stamped ────────────────────────────────────────────────────────────

describe("line 14: the engine's half: a refused list is stamped for the tick", { skip: macOnly }, () => {
  test("line 14: a refused read writes last-run.json and tick.json with the outcome and its instant, copies nothing, releases the lock", async () => {
    const b = bench()
    const db = path.join(storeOf(b.sb.home), "CloudRecordings.db")
    fs.chmodSync(db, 0o000)
    try {
      const t = Date.now()
      const { note, launcher } = await run(b, { now: () => t })
      assert.equal(note.outcome, "refused")
      assert.deepEqual(
        launcher.calls.map(c => c.verb),
        ["list"]
      )
      const tick = JSON.parse(fs.readFileSync(b.files.tick, "utf8"))
      assert.deepEqual([tick.last_list.outcome, tick.last_list.instant], ["refused", new Date(t).toISOString()])
      const last = JSON.parse(fs.readFileSync(b.files.lastRun, "utf8"))
      assert.equal(last.outcome, "refused")
      assert.deepEqual(copiedIds(b), [])
      assert.ok(!fs.existsSync(layout(b.sb.home).lock))
    } finally {
      fs.chmodSync(db, 0o644)
    }
  })

  test("line 14: a launch that fails or times out is stamped failed", async () => {
    const b = bench()
    const failing = (async () => ({ outcome: "launch-failed", result: null, exit: 3 })) as any
    const note = await runCopy({ workspace: b.ws, role: "tick", home: b.sb.home, env: b.sb.env, launcher: failing })
    assert.equal(note.outcome, "failed")
    assert.equal(JSON.parse(fs.readFileSync(b.files.tick, "utf8")).last_list.outcome, "failed")
  })
})

// ── the readers: paths, the Mac's hardware id, and the parsers ────────────────────────────────────

describe("the paths derive from one home", () => {
  test("home() is HOME; every path of the package lies under it; the key is 12 hex digits of the root's realpath", () => {
    const sb = sandbox()
    assert.equal(home({ HOME: sb.home }), sb.home)
    assert.throws(() => home({}), /HOME/)
    const l = layout(sb.home)
    for (const p of Object.values(l)) assert.ok(String(p).startsWith(sb.home + path.sep), String(p))
    const ws = workspaceIn(sb)
    assert.match(workspaceKey(ws), /^[0-9a-f]{12}$/)
    fs.symlinkSync(ws, path.join(sb.dir, "link-to-ws"))
    assert.equal(workspaceKey(path.join(sb.dir, "link-to-ws")), workspaceKey(ws))
  })

  test("homeMismatch names HOME and the user database's home when their realpaths differ", () => {
    const sb = sandbox()
    assert.deepEqual(
      homeMismatch({ HOME: sb.home }, () => sb.home),
      null
    )
    const m = homeMismatch({ HOME: sb.home }, () => "/Users/someone-else")
    assert.deepEqual(m, { home: sb.home, user: "/Users/someone-else" })
  })
})

describe("line 21: the Mac's id is bound to its hardware id", { skip: macOnly }, () => {
  test("line 21: hardware id: the real ioreg reader returns a UUID-shaped value, the same twice (read only)", () => {
    const a = readHardwareId()
    const b = readHardwareId()
    assert.ok(a, "ioreg gave no IOPlatformUUID")
    assert.match(a, /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/)
    assert.equal(a, b)
  })

  test("line 21: a machine-id written under one hardware id reads foreign under another, and a new id is written on renew", () => {
    const sb = sandbox()
    const hwA = () => "AAAAAAAA-0000-0000-0000-000000000001"
    const hwB = () => "BBBBBBBB-0000-0000-0000-000000000002"
    assert.equal(machineState(sb.home, hwA), null)
    const first = ensureMachineId(sb.home, hwA)
    assert.match(first.id, /^[0-9a-f-]{36}$/)
    assert.deepEqual(machineState(sb.home, hwA), { id: first.id, hardware: hwA(), foreign: false })
    assert.equal(ensureMachineId(sb.home, hwA).id, first.id, "the id changed on the same Mac")
    assert.equal(machineState(sb.home, hwB)?.foreign, true)
    assert.equal(ensureMachineId(sb.home, hwB).id, first.id, "a foreign state was renewed without being asked")
    const renewed = ensureMachineId(sb.home, hwB, { renew: true })
    assert.notEqual(renewed.id, first.id)
    assert.equal(machineState(sb.home, hwB)?.foreign, false)
    assert.ok(!fs.readFileSync(layout(sb.home).machineId, "utf8").includes(sb.home))
  })
})

describe("line 16: parsers", () => {
  const fixture = (name: string) => fs.readFileSync(path.join(HERE, "fixtures", name), "utf8")
  test("line 16: parsers: afinfo's estimated duration, on Task 0's capture", () => {
    assert.equal(afinfoDuration(fixture("afinfo-m4a.txt")), 3)
    assert.equal(afinfoDuration("File: x\nnot audio\n"), null)
    assert.equal(afinfoDuration("estimated duration: 61.25 sec"), 61.25)
  })
  test("line 16: parsers: launchctl print-disabled, on Task 0's capture", () => {
    const rows = printDisabled(fixture("print-disabled.txt"))
    assert.equal(rows.length, 11)
    assert.equal(rows.filter(r => r.disabled).length, 5)
    assert.equal(rows.filter(r => !r.disabled).length, 6)
    assert.deepEqual(
      rows.find(r => r.label === "com.apple.Siri.agent"),
      { label: "com.apple.Siri.agent", disabled: true }
    )
    assert.deepEqual(printDisabled(""), [])
  })
  test("line 16: parsers: ioreg's IOPlatformUUID line, in the shape Task 0 noted", () => {
    const text =
      '+-o Mac  <class IOPlatformExpertDevice>\n    {\n      "IOPlatformSerialNumber" = "X"\n      "IOPlatformUUID" = "0123ABCD-0000-4000-8000-00000000ABCD"\n    }\n'
    assert.equal(ioregPlatformUUID(text), "0123ABCD-0000-4000-8000-00000000ABCD")
    assert.equal(ioregPlatformUUID('"IOPlatformUUID" = "not-a-uuid"'), null)
  })
})

// ── line 10, test-stage fix pass: an error while filing prints no stack trace and no title ─────────────

describe("line 10: an error while filing prints no title", { skip: macOnly }, () => {
  const stepOn = async (m: Mac) => {
    const out = fakeSink()
    const err = fakeSink()
    const code = await step({
      argv: [],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out,
      err,
      launcher: launcherOf(m),
      pinned: m.pinned,
      hardware: () => m.hw,
    })
    return { code, out: out.text(), err: err.text() }
  }

  test("line 10: an inbox folder that cannot be read: the step prints no stack trace and no title, names the folder, keeps the spool, and files it once the folder can be read", async () => {
    const m = mac()
    assert.equal((await stepOn(m)).code, 0) // the first run takes the baseline
    addMemo(m.sb.home, { id: "M-SECRET", folder: 1, title: "acme secret merger" })
    const dest = path.join(m.sb.inbox, "meeting-recordings")
    fs.mkdirSync(dest, { recursive: true })
    fs.chmodSync(dest, 0o000)
    let r: { code: number; out: string; err: string }
    try {
      r = await stepOn(m)
    } finally {
      fs.chmodSync(dest, 0o755)
    }
    const said = r.out + r.err
    assert.doesNotMatch(said, /acme secret merger/i, "a title reached what the step printed")
    assert.doesNotMatch(said, /^\s+at /m, "a stack trace")
    assert.equal(r.code, 3, said)
    assert.match(r.out, /^voice memos: 0 filed into the inbox, /m, "no counts line")
    assert.ok(said.includes(dest), "the line does not name the inbox folder")
    assert.match(r.err, /EACCES/)
    assert.deepEqual(fakeSpool(m), ["M-SECRET.json", "M-SECRET.m4a"])
    const again = await stepOn(m)
    assert.equal(again.code, 0, again.out + again.err)
    assert.equal(fs.readdirSync(dest).filter(n => /acme secret merger\.m4a$/.test(n)).length, 1)
  })

  test("line 10: an inbox that is a file: no stack trace, no title, exit 3", async () => {
    const m = mac()
    assert.equal((await stepOn(m)).code, 0)
    addMemo(m.sb.home, { id: "M-SECRET", folder: 1, title: "acme secret merger" })
    fs.writeFileSync(path.join(m.sb.inbox, "meeting-recordings"), "not a folder\n")
    const r = await stepOn(m)
    assert.doesNotMatch(r.out + r.err, /acme secret merger|^\s+at /im)
    assert.equal(r.code, 3, r.out + r.err)
    assert.match(r.out, /^voice memos: 0 filed into the inbox, /m)
    assert.deepEqual(fakeSpool(m), ["M-SECRET.json", "M-SECRET.m4a"])
  })

  test("line 10: errorLine gives an fs error's code and call, never its path; the step's and the command's last resort use it", () => {
    const e = Object.assign(new Error("EACCES: permission denied, lstat '/x/2026-12-04 0930 acme secret merger.m4a'"), {
      code: "EACCES",
      syscall: "lstat",
      path: "/x/2026-12-04 0930 acme secret merger.m4a",
    })
    assert.equal(errorLine(e), "EACCES (lstat)")
    assert.equal(errorLine(new Error("first line\nsecond")), "first line")
    for (const f of [
      "bin/voice-memos-step.ts",
      "bin/dt-voice-memos.ts",
      "bin/voice-memos-tick.ts",
      "lib/voiceMemos/auto.ts",
    ]) {
      const text = fs.readFileSync(path.join(MODULE, f), "utf8")
      assert.doesNotMatch(text, /console\.error\(e\)/, `${f} prints a whole error`)
      assert.match(text, /errorLine\(/, `${f} does not print its last error with errorLine`)
    }
  })
})

// ── line 6, test-stage fix pass: a spool on a full volume ──────────────────────────────────────────────

describe("line 6: a spool on a full volume", { skip: macOnly }, () => {
  test("line 6: a write into the spool that fails for want of space: the step says so with its counts line (exit 3), and the next run files every memo once", async () => {
    const m = mac()
    const stepWith = async (at?: (point: string) => void) => {
      const out = fakeSink()
      const err = fakeSink()
      const code = await step({
        argv: [],
        platform: "darwin",
        env: m.env,
        home: m.sb.home,
        cwd: m.ws,
        out,
        err,
        launcher: launcherOf(m),
        pinned: m.pinned,
        hardware: () => m.hw,
        at,
      })
      return { code, out: out.text(), err: err.text() }
    }
    assert.equal((await stepWith()).code, 0) // the baseline
    const added: SyntheticMemo[] = [
      { id: "F-ONE", folder: 1, title: "full one", started: 900 },
      { id: "F-TWO", folder: 1, title: "full two", started: 800 },
      { id: "F-THREE", folder: 1, title: "full three", started: 700 },
    ]
    for (const x of added) addMemo(m.sb.home, x)
    let sidecars = 0
    const full = await stepWith(point => {
      if (point === "sidecar" && ++sidecars === 2)
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" })
    })
    assert.equal(full.code, 3, full.out + full.err)
    assert.match(full.out, /^voice memos: 1 filed into the inbox, /m, "no counts line")
    assert.match(full.err, /ENOSPC/)
    assert.match(full.err, /free space/)
    assert.doesNotMatch(full.err, /^voice-memos-step: ENOSPC/m, "a bare error line")
    const again = await stepWith()
    assert.equal(again.code, 0, again.out + again.err)
    const inbox = fs.readdirSync(path.join(m.sb.inbox, "meeting-recordings"))
    for (const x of added) assert.equal(inbox.filter(n => n.endsWith(`${x.title}.m4a`)).length, 1, x.id)
    assert.deepEqual(fakeSpool(m), [])
  })
})

// ── line 7, test-stage fix pass: a .qta waits in the spool while ffmpeg cannot be started ────────────────

describe("line 7: filing without ffmpeg", { skip: macOnly }, () => {
  test("line 7: without ffmpeg and ffprobe on PATH a .qta stays in the spool and its line in the list, a line names ffmpeg, and the next run with ffmpeg files it", async () => {
    const m = mac()
    const stepWith = async (PATH: string) => {
      const out = fakeSink()
      const err = fakeSink()
      const was = process.env.PATH
      process.env.PATH = PATH // what a spawn without its own environment would see
      try {
        const code = await step({
          argv: [],
          platform: "darwin",
          env: { ...m.env, PATH },
          home: m.sb.home,
          cwd: m.ws,
          out,
          err,
          launcher: launcherOf(m),
          pinned: m.pinned,
          hardware: () => m.hw,
        })
        return { code, out: out.text(), err: err.text() }
      } finally {
        process.env.PATH = was
      }
    }
    const full = m.env.PATH
    assert.equal((await stepWith(full)).code, 0) // the baseline
    addMemo(m.sb.home, { id: "Q-ONE", folder: 1, title: "quicktime meeting", ext: "qta", started: 900 })
    addMemo(m.sb.home, { id: "A-ONE", folder: 1, title: "aac meeting", started: 800 })
    const bare = await stepWith("/usr/bin:/bin:/usr/sbin:/sbin")
    assert.equal(bare.code, 0, bare.out + bare.err)
    assert.match(bare.out, /^voice memos: 1 filed into the inbox, /m)
    assert.match(bare.out + bare.err, /ffmpeg/, "no line names ffmpeg")
    assert.doesNotMatch(bare.out, /to copy again/)
    assert.deepEqual(fakeSpool(m), ["Q-ONE.json", "Q-ONE.qta"], "the .qta left the spool")
    assert.ok(fs.readFileSync(m.files.copied, "utf8").includes("Q-ONE\t"), "the .qta's line left the list")
    const again = await stepWith(full)
    assert.equal(again.code, 0, again.out + again.err)
    const inbox = fs.readdirSync(path.join(m.sb.inbox, "meeting-recordings"))
    assert.equal(
      inbox.filter(n => n.endsWith("quicktime meeting.m4a")).length,
      1,
      "the .qta was not filed once ffmpeg was there"
    )
    assert.equal(inbox.filter(n => n.endsWith("aac meeting.m4a")).length, 1)
    assert.deepEqual(fakeSpool(m), [])
  })
})

// ── line 6, test-stage fix pass: a lock folder that cannot be read ─────────────────────────────────────

describe("line 6: a lock folder that cannot be read", { skip: macOnly }, () => {
  test("line 6: (c) an unreadable lock folder is said at once, naming the folder, not taken for another copy after the wait", async () => {
    const m = mac()
    const lock = layout(m.sb.home).lock
    fs.mkdirSync(lock, { recursive: true })
    const dead = spawnSync("/usr/bin/true").pid
    fs.writeFileSync(
      path.join(lock, "owner.json"),
      JSON.stringify({ pid: dead, role: "step", key: m.key, instant: new Date().toISOString(), token: "x" })
    )
    fs.chmodSync(lock, 0o000)
    const out = fakeSink()
    const err = fakeSink()
    const launcher = launcherOf(m)
    const t0 = Date.now()
    let code: number
    try {
      code = await step({
        argv: [],
        platform: "darwin",
        env: m.env,
        home: m.sb.home,
        cwd: m.ws,
        out,
        err,
        launcher,
        pinned: m.pinned,
        hardware: () => m.hw,
        waitMs: 6000,
      })
    } finally {
      fs.chmodSync(lock, 0o755)
    }
    const said = out.text() + err.text()
    assert.ok(Date.now() - t0 < 4000, `waited ${Date.now() - t0} ms for a lock that cannot be read`)
    assert.doesNotMatch(said, /another copy holds/)
    assert.ok(said.includes(lock), "the line does not name the lock folder")
    assert.match(said, /cannot be read/)
    assert.equal(code, 3, said)
    assert.equal(launcher.calls.length, 0)
    // repaired (the folder removed, as a person would): the run goes on
    fs.rmSync(lock, { recursive: true, force: true })
    const again = await step({
      argv: [],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out: fakeSink(),
      err: fakeSink(),
      launcher: launcherOf(m),
      pinned: m.pinned,
      hardware: () => m.hw,
      waitMs: 0,
    })
    assert.equal(again, 0)
  })
})
