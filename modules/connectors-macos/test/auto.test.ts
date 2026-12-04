// CONNECTORS-MACOS 0.3.0: the switch per Mac and the agent (spec 12; acceptance lines 1, 2, 5 and 14, and the
// tick's half of lines 3, 4 and 21).
//
// Every run is on a temporary home with a synthetic store. `launchctl` is a stand-in (written per test, first on
// PATH) that records each call and never reaches the real one: a bootstrap of the agent's plist is recorded and
// "loaded", a one-shot helper job is run at once as the logic variant re-rooted at the temporary home, anything else
// is refused. In-process runs start the helper through the stand-in launcher (test/launchers.ts). The placed helper is
// a stand-in file pinned to its own sha256, or, where a child process checks it against the package's pin, a copy of
// the assembled shipped helper, which is never started (the stand-in launchctl starts the logic variant instead).
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import {
  MODULE,
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  buildLogicVariant,
  syntheticStore,
  storeOf,
  addMemo,
  ageMemo,
  workspaceIn,
  landed,
  census,
  sha256,
  FROZEN,
  type Sandbox,
  type SyntheticMemo,
} from "./helpers.ts"
import { directLauncher } from "./launchers.ts"
import {
  HW_A,
  HW_B,
  SETTLED,
  mac,
  sink,
  launcherOf,
  firstRead,
  on,
  off,
  tickOf,
  spool,
  agentCalls,
  plutil,
  type Mac,
} from "./fakeMac.ts"
import { main as step } from "../bin/voice-memos-step.ts"
import {
  autoOn,
  autoOff,
  tick,
  agentLabel,
  agentPlistFile,
  appDir,
  packageVersion,
  AGENT_PATH,
  BUSY_LIMIT_MS,
  type AutoOptions,
} from "../lib/voiceMemos/auto.ts"
import { readIntake, writeIntake, writeSeen, INTAKE_FILE } from "../lib/voiceMemos/intake.ts"
import { ensureMachineId, readHardwareId } from "../lib/voiceMemos/machine.ts"
import { layout, storeFolder, workspaceFiles, workspaceKey } from "../lib/voiceMemos/paths.ts"
import { acquire } from "../lib/voiceMemos/lock.ts"

after(cleanupSandboxes)

const MIN = 60_000
const AUTO = path.join(MODULE, "lib", "voiceMemos", "auto.ts")
const GATE_CHILD = path.join(MODULE, "test", "auto-gate-child.ts")
const TITLES = /northwind|New Recording|dentist|soon meeting|new meeting/i

// ── line 1 ─────────────────────────────────────────────────────────────────────────────────────────

describe("line 1: the agent copies on its own; the step files", { skip: macOnly }, () => {
  test("line 1: a tick puts a settled memo of Meetings into the spool, and the step files it under Release 1's name", async () => {
    const m = mac()
    await firstRead(m)
    const r = await on(m)
    assert.equal(r.code, 0, r.out + r.err)
    // what was there when intake started here is the baseline; a memo recorded after it is the agent's
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    const t = await tickOf(m)
    assert.equal(t.outcome, "ok")
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
    assert.equal(t.note?.counts.copied, 1)
    const out = sink()
    const code = await step({
      argv: [],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out,
      err: out,
      launcher: launcherOf(m),
      pinned: m.pinned,
      hardware: () => m.hw,
    })
    assert.equal(code, 0, out.text())
    assert.ok(
      landed(m.sb).some(n => /^\d{4}-\d{2}-\d{2} \d{4} new meeting\.m4a$/.test(n)),
      landed(m.sb).join(" | ")
    )
    assert.match(out.text(), /^voice memos: 1 filed into the inbox, .* · automatic intake: on here$/m)
    assert.deepEqual(spool(m), [])
  })

  test("line 1: a memo changed 10 s before the tick is in the spool within five fake minutes: the re-check, its mtime back-dated to the instant the tick sleeps to", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    addMemo(m.sb.home, { id: "M-SOON", folder: 1, title: "soon meeting", changed: 10 })
    let offset = 0
    const slept: number[] = []
    const t = await tickOf(m, {
      now: () => Date.now() + offset,
      sleep: async ms => {
        slept.push(ms)
        offset += ms
        // the fake instant the tick sleeps to: the memo's file was last changed that long before it
        ageMemo(m.sb.home, "M-SOON.m4a", 10 + ms / 1000)
      },
    })
    assert.equal(t.outcome, "ok")
    assert.equal(t.runs, 2, "the tick did not come back for the settling memo")
    assert.equal(slept.length, 1)
    assert.ok(slept[0] >= 110_000 && slept[0] <= 130_000, `slept ${slept[0]} ms`)
    assert.ok(offset <= 5 * MIN)
    assert.ok(spool(m).includes("M-SOON.m4a"), spool(m).join(" "))
  })

  test("line 1: a tick that meets the Mac's lock held does not take the store's change as seen: ok, busy, then the store unchanged → the next tick still lists and spools the memo", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const t0 = Date.now()
    let clock = t0
    const first = await tickOf(m, { now: () => clock, storeMtime: () => 1000 })
    assert.equal(first.outcome, "ok")
    // a memo lands (the store's mtime moves) while another run on this Mac holds the lock, for the whole busy tick
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    const other = await acquire("step", "another-workspace", { home: m.sb.home })
    assert.ok(other, "the test could not take the Mac's lock")
    let busy
    try {
      busy = await tickOf(m, {
        now: () => clock,
        storeMtime: () => 2000,
        sleep: async ms => {
          clock += ms
        },
      })
    } finally {
      other.release()
    }
    assert.equal(busy.outcome, "busy")
    assert.deepEqual(spool(m), [])
    // the tick gave up only at its bound, never past it
    assert.ok(clock - t0 <= BUSY_LIMIT_MS, `${clock - t0} ms`)
    // the lock is free; nothing changes in the store any more: the next tick still lists, and the memo is spooled
    clock += MIN
    const next = await tickOf(m, { now: () => clock, storeMtime: () => 2000 })
    assert.equal(next.outcome, "ok", "the tick after the busy one was quiet: the change was taken as seen")
    assert.equal(next.launcher.calls.filter((c: any) => c.verb === "list").length, 1)
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
  })

  test("line 1: a tick that meets the Mac's lock held for five minutes keeps coming back, and the memo is in the spool within a minute of the lock's release", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    const other = await acquire("step", "another-workspace", { home: m.sb.home })
    assert.ok(other, "the test could not take the Mac's lock")
    let offset = 0
    let releasedAt = -1
    const slept: number[] = []
    let t
    try {
      t = await tickOf(m, {
        now: () => Date.now() + offset,
        storeMtime: () => 2000,
        sleep: async ms => {
          slept.push(ms)
          offset += ms
          // the other run (a backlog copy, a long filing) holds the lock for five minutes, then ends
          if (releasedAt < 0 && offset >= 5 * MIN) {
            other.release()
            releasedAt = offset
          }
        },
      })
    } finally {
      other.release()
    }
    assert.ok(releasedAt >= 0, `the tick gave up before the lock was released (slept ${slept.join(",")})`)
    assert.equal(t.outcome, "ok", `slept ${slept.join(",")}`)
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
    assert.ok(offset - releasedAt <= MIN, `spooled ${offset - releasedAt} ms after the release`)
  })

  test("line 1: a tick that meets the Mac's lock held comes back on its own, and the memo is in the spool within five fake minutes", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    const other = await acquire("step", "another-workspace", { home: m.sb.home })
    assert.ok(other, "the test could not take the Mac's lock")
    let offset = 0
    const slept: number[] = []
    let t
    try {
      t = await tickOf(m, {
        now: () => Date.now() + offset,
        storeMtime: () => 2000,
        sleep: async ms => {
          slept.push(ms)
          offset += ms
          other.release() // the other run ends while the tick waits
        },
      })
    } finally {
      other.release()
    }
    assert.equal(t.outcome, "ok")
    assert.equal(slept.length, 1, "the busy tick did not come back for the memo")
    assert.ok(offset <= 5 * MIN, `slept ${offset} ms`)
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
  })

  test(
    "line 1: (slow, real time) the helper's own clock and the tick agree: a memo changed 10 s before the tick is spooled by that tick",
    { timeout: 400_000 },
    async () => {
      const m = mac()
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      addMemo(m.sb.home, { id: "M-SOON", folder: 1, title: "soon meeting", changed: 10 })
      const t0 = Date.now()
      const t = await tickOf(m)
      const took = Date.now() - t0
      assert.equal(t.runs, 2)
      assert.ok(spool(m).includes("M-SOON.m4a"), spool(m).join(" "))
      assert.ok(took >= 100_000 && took <= 5 * MIN, `took ${took} ms`)
    }
  )

  test("line 1: plist: what auto on wrote, read back with plutil", async () => {
    const m = mac()
    await firstRead(m)
    const r = await on(m)
    assert.equal(r.code, 0, r.err)
    const file = agentPlistFile(m.key, m.sb.home)
    assert.equal(path.dirname(file), path.join(m.sb.home, "Library", "LaunchAgents"))
    const p = plutil(file)
    const version = packageVersion()
    assert.equal(p.Label, `dev.dreamteamer.voice-memos-auto.${m.key}`)
    assert.deepEqual(p.ProgramArguments, [
      process.execPath,
      path.join(appDir(version, m.sb.home), "tick.js"),
      "--workspace-key",
      m.key,
    ])
    assert.deepEqual(p.WatchPaths, [storeFolder(m.sb.home)])
    assert.deepEqual(p.EnvironmentVariables, { PATH: AGENT_PATH })
    assert.equal(p.StartInterval, 3600)
    assert.equal(p.ThrottleInterval, 60)
    assert.equal(p.ProcessType, "Background")
    assert.equal(p.RunAtLoad, true)
    assert.equal(p.LowPriorityIO, true)
    assert.equal(p.StandardOutPath, m.files.log)
    assert.equal(p.StandardErrorPath, m.files.log)
    assert.ok(!("KeepAlive" in p))
    // loaded once, in the user's GUI domain
    const boots = agentCalls(m).filter(c => c[0] === "bootstrap")
    assert.deepEqual(boots, [["bootstrap", `gui/${process.getuid?.()}`, file]])
    // what it printed: the Login Items notice and the commit and push of the intake file
    assert.match(r.out, /Login Items/)
    assert.match(
      r.out,
      /git add voice-memos-intake\.json && git commit -m "Voice Memos intake on Mac15,3 [0-9a-f]{4}" && git push/
    )
    const intake = readIntake(m.ws)
    assert.equal(
      intake.state === "ok" && intake.intake.holder?.name,
      `Mac15,3 ${intake.state === "ok" && intake.intake.holder?.mac.replace(/-/g, "").slice(-4)}`
    )
    assert.doesNotMatch(fs.readFileSync(path.join(m.ws, INTAKE_FILE), "utf8"), /\/|Meetings|Users|home/)
  })

  test("line 1: installed copy: node C/app/<version>/tick.js imports only node: builtins and its own folder, and a tick completes on the synthetic store", async () => {
    // the real hardware reader here and in the child (read only), so the child's tick sees this Mac
    const m = mac(SETTLED, { shipped: true, hw: readHardwareId() ?? HW_A })
    await firstRead(m)
    const r = await on(m, { hardware: readHardwareId })
    assert.equal(r.code, 0, r.err)
    const app = appDir(packageVersion(), m.sb.home)
    // every import of the copy is node: or a relative path that stays inside it
    const files = census(app).filter(f => f.endsWith(".js"))
    assert.ok(
      files.includes("tick.js") &&
        files.includes("bin/voice-memos-tick.js") &&
        files.includes("lib/voiceMemos/engine.js")
    )
    for (const f of files) {
      const text = fs.readFileSync(path.join(app, f), "utf8")
      for (const [, spec] of text.matchAll(/(?:^|\n)\s*(?:import|export)[^"'\n]*?from\s*["']([^"']+)["']/g)) {
        if (spec.startsWith("node:")) continue
        assert.ok(spec.startsWith("."), `${f} imports ${spec}`)
        const target = path.resolve(path.dirname(path.join(app, f)), spec)
        assert.ok(
          target.startsWith(app + path.sep) && fs.existsSync(target),
          `${f} imports ${spec}, outside the copy or missing`
        )
      }
    }
    assert.ok(fs.existsSync(path.join(app, "helper.lock.json")), "the copy carries no pin for the placed helper")
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    // as launchd starts it: the plist's node and arguments; the stand-in launchctl first on PATH
    const p = plutil(agentPlistFile(m.key, m.sb.home))
    const child = spawnSync(p.ProgramArguments[0], p.ProgramArguments.slice(1), {
      env: m.env,
      cwd: "/",
      encoding: "utf8",
      timeout: 180_000,
    })
    assert.equal(child.status, 0, child.stdout + child.stderr)
    assert.match(child.stdout, /^\S+ tick ok runs=1 copied=1 /m)
    assert.doesNotMatch(child.stdout + child.stderr, TITLES)
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
    // the helper job went through the stand-in, as the shipped launcher writes it
    assert.ok(m.ctl.calls().some(c => c[0] === "bootstrap" && /dev\.dreamteamer\.voice-memos-helper\./.test(c[2])))
  })
})

// ── line 2 ─────────────────────────────────────────────────────────────────────────────────────────

describe("line 2: a person's act", { skip: macOnly }, () => {
  /** Without a terminal: the shipped entry, `node lib/voiceMemos/auto.ts <args>`. With one (`script`): the gate as shipped, in auto-gate-child.ts. */
  const run = (m: Mac, args: string[], { word = "ON", terminal = false } = {}) => {
    if (!terminal) {
      const r = spawnSync(process.execPath, [AUTO, ...args], {
        env: m.env,
        cwd: m.ws,
        input: `${word}\n`,
        encoding: "utf8",
        timeout: 180_000,
      })
      return { code: r.status, out: `${r.stdout}${r.stderr}` }
    }
    // a terminal made by `script`, the word written into it through a pipe a second after the start, the pipe held
    // open until the command ends (script reads a pipe, not node's socket, and sends end-of-file when it closes)
    const dir = fs.mkdtempSync(path.join(m.sb.dir, "script-"))
    const sh = [
      `(sleep 1; printf '%s\\n' "$WORD"; while [ ! -e "$DONE" ]; do sleep 0.2; done) |`,
      '  { /usr/bin/script -q /dev/null "$NODE" "$CHILD" "$CONFIG"; echo $? > "$RC"; touch "$DONE"; }',
      'exit "$(cat "$RC")"',
    ].join("\n")
    const r = spawnSync("/bin/sh", ["-c", sh, "sh", ...args], {
      env: {
        ...m.env,
        DONE: path.join(dir, "done"),
        RC: path.join(dir, "rc"),
        NODE: process.execPath,
        CHILD: GATE_CHILD,
        CONFIG: JSON.stringify({
          root: m.ws,
          home: m.sb.home,
          env: m.env,
          program: buildLogicVariant(),
          pinned: m.pinned,
          hardware: m.hw,
          takeOver: args.includes("--take-over"),
        }),
        WORD: word,
      },
      cwd: m.ws,
      encoding: "utf8",
      timeout: 180_000,
    })
    return { code: r.status, out: `${r.stdout}${r.stderr}` }
  }
  const nothingChanged = (m: Mac, before: string[]) => {
    assert.deepEqual(census(layout(m.sb.home).c), before, "a file under C changed")
    assert.ok(!fs.existsSync(agentPlistFile(m.key, m.sb.home)))
    assert.ok(!fs.existsSync(path.join(m.ws, INTAKE_FILE)))
    assert.deepEqual(m.ctl.calls(), [], "launchctl was called")
  }

  test("line 2: with no terminal, auto on and --take-over write no file and call no launchctl, and say it is a person's act", async () => {
    const m = mac(SETTLED, { shipped: true })
    await firstRead(m)
    const before = census(layout(m.sb.home).c)
    for (const args of [["on"], ["on", "--take-over"]]) {
      const r = run(m, args, { word: args.includes("--take-over") ? "TAKE OVER" : "ON" })
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /a person's act/)
      nothingChanged(m, before)
    }
  })

  test("line 2: with a terminal and a wrong word, the same", async () => {
    const m = mac(SETTLED, { shipped: true })
    await firstRead(m)
    const before = census(layout(m.sb.home).c)
    for (const word of ["yes", "on", "ON please", ""]) {
      const r = run(m, ["on"], { word, terminal: true })
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /the word was not ON; nothing was changed/)
      nothingChanged(m, before)
    }
  })

  test("line 2: under script with the word piped in, the gate passes (it stops a slip, not a program that means to pass it)", async () => {
    const m = mac(SETTLED, { shipped: true })
    await firstRead(m)
    const r = run(m, ["on"], { word: "ON", terminal: true })
    assert.equal(r.code, 0, r.out)
    assert.ok(fs.existsSync(agentPlistFile(m.key, m.sb.home)))
    assert.ok(agentCalls(m).some(c => c[0] === "bootstrap"))
    const intake = readIntake(m.ws)
    assert.ok(intake.state === "ok" && intake.intake.holder)
    assert.doesNotMatch(r.out, TITLES)
  })
})

describe("line 2: refusals", { skip: macOnly }, () => {
  /** A refusal: its code, its words, the word never asked, nothing written for the agent, launchctl never called. */
  const refused = (m: Mac, r: Awaited<ReturnType<typeof on>>, code: number, words: RegExp) => {
    assert.equal(r.code, code, r.out + r.err)
    assert.match(r.err, words)
    assert.match(r.err, /nothing was changed/)
    assert.equal(r.asked, 0, "the word was asked before the refusal")
    assert.ok(!fs.existsSync(agentPlistFile(m.key, m.sb.home)))
    assert.ok(!fs.existsSync(path.join(layout(m.sb.home).c, "app")))
    assert.ok(!fs.existsSync(m.files.auto))
    assert.deepEqual(agentCalls(m), [])
    assert.equal((r.launcher as any).calls?.length ?? 0, 0, "a helper was started")
  }

  test("line 2: refusals: not a Mac", async () => {
    const m = mac()
    await firstRead(m)
    refused(m, await on(m, { platform: "linux" }), 2, /not a Mac/)
  })

  test("line 2: refusals: HOME is not the account's home (9.1)", async () => {
    const m = mac()
    await firstRead(m)
    const elsewhere = fs.mkdtempSync(path.join(m.sb.dir, "account-"))
    const r = await on(m, { userHome: () => elsewhere })
    refused(m, r, 2, /HOME .* is not your account's home/)
    assert.ok(r.err.includes(elsewhere) && r.err.includes(m.sb.home), "both homes are not named")
  })

  test("line 2: refusals: the node that runs it lives under ~/Documents of the home (a consent prompt for the agent)", async () => {
    const m = mac()
    await firstRead(m)
    for (const folder of [
      "Documents",
      "Desktop",
      "Downloads",
      "Library/Mobile Documents",
      "Library/CloudStorage/Drive",
    ]) {
      const node = path.join(m.sb.home, folder, "node", "bin", "node")
      fs.mkdirSync(path.dirname(node), { recursive: true })
      fs.writeFileSync(node, "")
      refused(m, await on(m, { node }), 2, /consent prompt/)
    }
  })

  test("line 2: refusals: no helper placed, or not the pinned one", async () => {
    const m = mac()
    await firstRead(m)
    refused(m, await on(m, { pinned: "0".repeat(64) }), 4, /not the one this package pins/)
    fs.rmSync(layout(m.sb.home).helper)
    refused(m, await on(m), 4, /not placed on this Mac/)
  })

  test("line 2: refusals: the last read here was not ok (no read yet, or refused)", async () => {
    const m = mac()
    refused(m, await on(m), 3, /last read .* was not ok \(none yet\)/)
    fs.mkdirSync(m.files.dir, { recursive: true })
    fs.writeFileSync(m.files.lastRun, JSON.stringify({ outcome: "refused" }))
    refused(m, await on(m), 3, /was not ok \(refused\).*voice-memos-step --dry-run/)
  })

  test("line 2: refusals: VOICE_MEMOS_FOLDER is a name the helper refuses, or the last read found no such folder", async () => {
    const m = mac()
    await firstRead(m)
    for (const folder of ["Meet\u0007ings", "x".repeat(256)])
      refused(
        m,
        await on(m, { env: { ...m.env, VOICE_MEMOS_FOLDER: folder } }),
        5,
        /VOICE_MEMOS_FOLDER is not a folder name the helper takes/
      )
    fs.writeFileSync(m.files.lastRun, JSON.stringify({ outcome: "no-folder", folder: "Meetings" }))
    refused(m, await on(m), 5, /found no Voice Memos folder/)
  })

  test("line 2: refusals: another workspace on this Mac holds the folder (9.6)", async () => {
    const m = mac()
    await firstRead(m)
    fs.writeFileSync(
      layout(m.sb.home).folders,
      JSON.stringify({ Meetings: { key: "0123456789ab", name: "client-ws" } })
    )
    refused(m, await on(m), 6, /held by the workspace client-ws.*folder release/)
  })

  test("line 3: another Mac holds intake: auto on exits 6 and names it and since when, with the two ways on", async () => {
    const m = mac()
    await firstRead(m)
    writeIntake(m.ws, { mac: "the-other-mac", name: "Mac14,2 beef" }, "taken over", {
      now: () => Date.parse("2026-12-01T09:00:00Z"),
    })
    const r = await on(m)
    refused(m, r, 6, /intake is held by Mac14,2 beef since 2026-12-01T09:00:00\.000Z/)
    assert.match(r.err, /auto off/)
    assert.match(r.err, /auto on --take-over/)
  })

  test("line 21: a Mac whose state came from another Mac does not take intake without --take-over", async () => {
    const m = mac()
    await firstRead(m)
    writeIntake(m.ws, { mac: ensureMachineId(m.sb.home, () => HW_A).id, name: "Mac15,3 aaaa" }, "taken over")
    refused(m, await on(m, { hardware: () => HW_B }), 6, /came from another Mac/)
  })
})

// ── line 4: --take-over; and the tick's half of lines 3, 4 and 21 ─────────────────────────────────

describe(
  "line 4: taking intake over; the tick of a Mac that does not hold it starts no helper",
  { skip: macOnly },
  () => {
    test("line 4: auto on --take-over takes the word TAKE OVER, makes this Mac the holder and records the one it was taken from", async () => {
      const m = mac()
      await firstRead(m)
      writeIntake(m.ws, { mac: "the-old-mac", name: "Mac14,2 beef" }, "taken over")
      const wrong = await on(m, { takeOver: true, word: "ON" })
      assert.equal(wrong.code, 1)
      assert.match(wrong.err, /the word was not TAKE OVER/)
      const r = await on(m, { takeOver: true })
      assert.equal(r.code, 0, r.err)
      assert.match(r.out, /taken over from Mac14,2 beef/)
      const read = readIntake(m.ws)
      assert.equal(read.state, "ok")
      if (read.state !== "ok") return
      assert.equal(read.intake.holder?.mac, ensureMachineId(m.sb.home, () => m.hw).id)
      assert.deepEqual([read.intake.previous?.mac, read.intake.previous?.how], ["the-old-mac", "taken over"])
    })

    test("line 4: on the old Mac, once its step has written intake-seen.json naming the new holder, the tick starts no helper", async () => {
      const m = mac()
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
      // the new Mac took intake over; this Mac pulled, and its step ran
      writeIntake(m.ws, { mac: "the-new-mac", name: "Mac14,2 beef" }, "taken over")
      const out = sink()
      await step({
        argv: [],
        platform: "darwin",
        env: m.env,
        home: m.sb.home,
        cwd: m.ws,
        out,
        err: out,
        launcher: launcherOf(m),
        pinned: m.pinned,
        hardware: () => m.hw,
      })
      assert.match(out.text(), /intake is held by Mac14,2 beef/)
      const t = await tickOf(m)
      assert.equal(t.outcome, "other-mac")
      assert.equal(t.starts, 0)
      assert.deepEqual(spool(m), [])
    })

    test("line 3: the tick, with intake-seen.json naming another Mac: no helper start, whatever triggered it", async () => {
      const m = mac()
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      writeIntake(m.ws, { mac: "another-mac", name: "Mac14,2 beef" }, "taken over")
      writeSeen(m.key, readIntake(m.ws), m.sb.home)
      for (let i = 0; i < 3; i++) {
        const t = await tickOf(m, { storeMtime: () => i })
        assert.deepEqual([t.outcome, t.starts], ["other-mac", 0])
      }
    })

    test("line 21: the tick, on a Mac whose machine-id names another hardware id: no helper start", async () => {
      const m = mac()
      await firstRead(m)
      assert.equal((await on(m)).code, 0)
      addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
      const launcher = launcherOf(m)
      const t = await tick({ key: m.key, home: m.sb.home, env: m.env, hardware: () => HW_B, launcher })
      assert.equal(t.outcome, "foreign")
      assert.equal(launcher.calls.length, 0)
      assert.deepEqual(spool(m), [])
    })
  }
)

// ── line 5: auto off ───────────────────────────────────────────────────────────────────────────────

describe("line 5: auto off", { skip: macOnly }, () => {
  test("line 5: after auto off: no plist, no C/app, launchctl saw bootout, intake released, and the next step files the spool", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    assert.ok(fs.existsSync(path.join(layout(m.sb.home).c, "app")))
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    await tickOf(m)
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
    const r = await off(m)
    assert.equal(r.code, 0, r.out)
    assert.ok(!fs.existsSync(agentPlistFile(m.key, m.sb.home)), "the plist is still there")
    assert.ok(!fs.existsSync(path.join(layout(m.sb.home).c, "app")), "the installed copy is still there")
    assert.ok(agentCalls(m).some(c => c[0] === "bootout" && c[1] === `gui/${process.getuid?.()}/${agentLabel(m.key)}`))
    const print = spawnSync("launchctl", ["print", `gui/${process.getuid?.()}/${agentLabel(m.key)}`], { env: m.env })
    assert.notEqual(print.status, 0, "the agent is still loaded")
    const read = readIntake(m.ws)
    assert.ok(read.state === "ok")
    if (read.state !== "ok") return
    assert.equal(read.intake.holder, null)
    assert.equal(read.intake.previous?.how, "switched off")
    assert.equal(JSON.parse(fs.readFileSync(m.files.auto, "utf8")).on, false)
    assert.match(r.out, /git add voice-memos-intake\.json/)
    // the spool stays, and the next step files it
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
    const out = sink()
    const code = await step({
      argv: [],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out,
      err: out,
      launcher: launcherOf(m),
      pinned: m.pinned,
      hardware: () => m.hw,
    })
    assert.equal(code, 0, out.text())
    assert.match(out.text(), /^voice memos: 1 filed into the inbox, .* · automatic intake: off here$/m)
    assert.deepEqual(spool(m), [])
    // the tick of an agent switched off starts nothing
    const t = await tickOf(m)
    assert.deepEqual([t.outcome, t.starts], ["off", 0])
  })
})

// ── line 14 ────────────────────────────────────────────────────────────────────────────────────────

describe("line 14: the tick starts the helper rarely", { skip: macOnly }, () => {
  test("line 14: after a refused list, ticks for the next 30 minutes start no helper, whatever their trigger", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const db = path.join(storeOf(m.sb.home), "CloudRecordings.db")
    const t0 = Date.now()
    fs.chmodSync(db, 0o000)
    let starts = 0
    try {
      const first = await tickOf(m, { now: () => t0, storeMtime: () => 1 })
      assert.equal(first.outcome, "refused")
      starts += first.starts
      for (let minute = 1; minute < 30; minute++) {
        // a change every time (the watch), and a settle instant long passed
        const tickFile = JSON.parse(fs.readFileSync(m.files.tick, "utf8"))
        fs.writeFileSync(m.files.tick, JSON.stringify({ ...tickFile, settle_at: new Date(t0).toISOString() }))
        const t = await tickOf(m, { now: () => t0 + minute * MIN, storeMtime: () => 1 + minute })
        assert.equal(t.outcome, "waiting", `minute ${minute}`)
        starts += t.starts
      }
    } finally {
      fs.chmodSync(db, 0o644)
    }
    assert.equal(starts, 1, "a helper was started inside the 30 minutes")
    const later = await tickOf(m, { now: () => t0 + 31 * MIN, storeMtime: () => 99 })
    assert.equal(later.outcome, "ok")
    assert.equal(later.starts, 1)
  })

  test("line 14: quiet: the helper's own run fires the watch; with the store folder's mtime unchanged and nothing settling, one start in twenty minutes", async () => {
    const m = mac([
      { id: "M-ONE", folder: 1, title: "first meeting" },
      { id: "M-TWO", folder: 1, title: "second meeting" },
    ])
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const inner = launcherOf(m)
    const db = path.join(storeOf(m.sb.home), "CloudRecordings.db")
    // a stand-in helper whose run touches the watched folder's files (as the real one's read fires the watch)
    const touching = Object.assign(
      async (verb: any, job: string, args: string[]) => {
        const r = await inner(verb, job, args)
        const at = new Date()
        fs.utimesSync(db, at, fs.statSync(db).mtime)
        return r
      },
      { calls: inner.calls }
    )
    const t0 = Date.now()
    const outcomes: string[] = []
    for (let minute = 0; minute <= 20; minute++) {
      const t = await tickOf(m, { now: () => t0 + minute * MIN, launcher: touching })
      outcomes.push(t.outcome)
    }
    assert.equal(inner.calls.filter(c => c.verb === "list").length, 1, outcomes.join(" "))
    assert.deepEqual(outcomes.slice(1), Array(20).fill("quiet"))
  })

  test("line 14: quiet: where stat of the store folder is refused, at most one start per 10 minutes", async () => {
    const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const launcher = launcherOf(m)
    const t0 = Date.now()
    const startedAt: number[] = []
    for (let minute = 0; minute <= 25; minute++) {
      const before = launcher.calls.length
      await tickOf(m, { now: () => t0 + minute * MIN, storeMtime: () => null, launcher })
      if (launcher.calls.length > before) startedAt.push(minute)
    }
    // auto on's baseline list, at minute 0, is the first start: the next come ten minutes apart
    assert.deepEqual(startedAt, [10, 20])
  })

  test("line 14: an hour without a list starts the helper even when nothing changed (the net under the watch)", async () => {
    const m = mac([{ id: "M-ONE", folder: 1, title: "first meeting" }])
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const launcher = launcherOf(m)
    const t0 = Date.now()
    await tickOf(m, { now: () => t0, storeMtime: () => 7, launcher })
    await tickOf(m, { now: () => t0 + 59 * MIN, storeMtime: () => 7, launcher })
    assert.equal(launcher.calls.length, 1)
    await tickOf(m, { now: () => t0 + 61 * MIN, storeMtime: () => 7, launcher })
    assert.equal(launcher.calls.length, 2)
  })
})

// ── line 4, test-stage fix pass: a new Mac takes intake over from a lost one ──────────────────────

describe("line 4: a new Mac takes intake over from a Mac that is gone", { skip: macOnly }, () => {
  const LOST = { mac: "the-lost-mac", name: "Mac14,2 dead" }

  test("line 4: a new Mac whose first read stops at the intake file takes intake over: auto on --take-over makes the read itself", async () => {
    const m = mac()
    writeIntake(m.ws, LOST, "taken over")
    // the documented first read on the new Mac: intake is held by the lost Mac, so it reads nothing
    const out = sink()
    const err = sink()
    const launcher = launcherOf(m)
    const dry = await step({
      argv: ["--dry-run"],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out,
      err,
      launcher,
      pinned: m.pinned,
      hardware: () => m.hw,
    })
    assert.equal(dry, 0, out.text() + err.text())
    assert.match(out.text(), /intake is held by Mac14,2 dead; this Mac copies nothing/)
    assert.equal(launcher.calls.length, 0)
    // plain auto on refuses, naming the holder; --take-over is the way on, and its run is the first read
    assert.equal((await on(m)).code, 6)
    const r = await on(m, { takeOver: true })
    assert.equal(r.code, 0, r.out + r.err)
    assert.match(r.out, /taken over from Mac14,2 dead/)
    const read = readIntake(m.ws)
    assert.equal(read.state, "ok")
    if (read.state !== "ok") return
    assert.equal(read.intake.holder?.mac, ensureMachineId(m.sb.home, () => m.hw).id)
    assert.deepEqual([read.intake.previous?.mac, read.intake.previous?.how], ["the-lost-mac", "taken over"])
    assert.ok(fs.existsSync(m.files.baseline), "no baseline was taken")
    assert.ok(
      agentCalls(m).some(c => c[0] === "bootstrap"),
      "the agent was not loaded"
    )
  })

  test("line 4: --take-over whose read is refused (no grant yet) switches nothing on, leaves the intake file, and says how to grant", async () => {
    const m = mac()
    writeIntake(m.ws, LOST, "taken over")
    const before = fs.readFileSync(path.join(m.ws, INTAKE_FILE), "utf8")
    const refusing = Object.assign(async () => ({ outcome: "answered" as const, result: { outcome: "refused" } }), {
      calls: [],
    })
    const r = await on(m, { takeOver: true, launcher: refusing })
    assert.equal(r.code, 3, r.out + r.err)
    assert.match(r.err, /Full Disk Access/)
    assert.equal(fs.readFileSync(path.join(m.ws, INTAKE_FILE), "utf8"), before)
    assert.ok(!fs.existsSync(agentPlistFile(m.key, m.sb.home)))
    assert.deepEqual(agentCalls(m), [])
  })
})

// ── line 27: auto on again on the holder keeps the baseline ───────────────────────────────────────

describe("line 27: auto on run again on the Mac that holds intake", { skip: macOnly }, () => {
  test("line 27: an uncopied settled memo survives auto on run again on the holder, and is copied by the next run", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    const before = fs.readFileSync(m.files.baseline, "utf8")
    // a memo the agent has not copied yet (the wait after a refused read, the Mac asleep, the lock busy)
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    const again = await on(m) // the package was updated, or the person runs it again
    assert.equal(again.code, 0, again.out + again.err)
    assert.ok(
      !fs.readFileSync(m.files.baseline, "utf8").includes("M-NEW"),
      "auto on again put the memo into the baseline"
    )
    assert.equal(fs.readFileSync(m.files.baseline, "utf8"), before)
    const t = await tickOf(m, { storeMtime: () => Math.random() })
    assert.equal(t.outcome, "ok")
    assert.deepEqual(spool(m), ["M-NEW.json", "M-NEW.m4a"])
  })

  test("line 27: a Mac that newly takes intake writes a new baseline: auto on after auto off", async () => {
    const m = mac()
    await firstRead(m)
    assert.equal((await on(m)).code, 0)
    assert.equal((await off(m)).code, 0)
    addMemo(m.sb.home, { id: "M-OFF", folder: 1, title: "new meeting" })
    assert.equal((await on(m)).code, 0)
    assert.ok(
      fs.readFileSync(m.files.baseline, "utf8").includes("M-OFF"),
      "auto on after auto off kept the old baseline"
    )
    const t = await tickOf(m, { storeMtime: () => Math.random() })
    assert.equal(t.outcome, "ok")
    assert.deepEqual(spool(m), [])
  })
})

describe("line 27: a Mac whose own step copied with no intake holder, newly taking intake", { skip: macOnly }, () => {
  const stepHere = async (m: Mac) => {
    const out = sink()
    const code = await step({
      argv: [],
      platform: "darwin",
      env: m.env,
      home: m.sb.home,
      cwd: m.ws,
      out,
      err: out,
      launcher: launcherOf(m),
      pinned: m.pinned,
      hardware: () => m.hw,
    })
    assert.equal(code, 0, out.text())
  }

  test("line 27: a settled memo this Mac's step had not copied yet, with no Mac ever holding intake, is copied by the agent after the first auto on", async () => {
    const m = mac([])
    await stepHere(m) // the step copies by hand (no intake file): its first run takes the baseline of an empty folder
    addMemo(m.sb.home, { id: "M-SETTLED", folder: 1, title: "new meeting" })
    addMemo(m.sb.home, { id: "M-RECORDING", folder: 1, title: "soon meeting", duration: 0 })
    const r = await on(m)
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(
      !fs.readFileSync(m.files.baseline, "utf8").includes("M-SETTLED"),
      "auto on put a memo no Mac had copied into the baseline: no Mac files it"
    )
    const t = await tickOf(m, { storeMtime: () => Math.random() })
    assert.equal(t.outcome, "ok")
    assert.deepEqual(spool(m), ["M-SETTLED.json", "M-SETTLED.m4a"])
  })

  test("line 27: a Mac taking intake after another Mac held it still writes a new baseline (that Mac may have filed what is there)", async () => {
    const m = mac([])
    await stepHere(m)
    writeIntake(m.ws, { mac: "the-other-mac", name: "Mac14,2 beef" }, "taken over")
    writeIntake(m.ws, null, "switched off")
    addMemo(m.sb.home, { id: "M-OTHER", folder: 1, title: "new meeting" })
    const r = await on(m)
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(fs.readFileSync(m.files.baseline, "utf8").includes("M-OTHER"))
    const t = await tickOf(m, { storeMtime: () => Math.random() })
    assert.equal(t.outcome, "ok")
    assert.deepEqual(spool(m), [])
  })
})

// ── no title in what the agent leaves ──────────────────────────────────────────────────────────────

describe("the agent leaves no title", { skip: macOnly }, () => {
  test("auto on, ticks and auto off leave no memo title under C but a spool sidecar, in the plist, or in what they print", async () => {
    const m = mac()
    await firstRead(m)
    const r = await on(m)
    addMemo(m.sb.home, { id: "M-NEW", folder: 1, title: "new meeting" })
    await tickOf(m)
    const c = layout(m.sb.home).c
    for (const f of census(c).filter(f => !f.endsWith("/") && !/^spool\/[0-9a-f]{12}\/[^/]+\.json$/.test(f)))
      assert.doesNotMatch(fs.readFileSync(path.join(c, f), "latin1"), TITLES, f)
    assert.doesNotMatch(fs.readFileSync(agentPlistFile(m.key, m.sb.home), "utf8"), TITLES)
    const o = await off(m)
    assert.doesNotMatch(r.out + r.err + o.out, TITLES)
  })
})
