// CONNECTORS-MACOS 0.4.0, acceptance line 25 (amendment A, spec 23.4, last bullet): automatic intake is off by
// default. A fresh install, `dt compile`, `dt doctor`, `setup`, `setup` over a 0.2.0 helper and a reinstall over an
// installed copy leave no agent loaded and no agent plist, and `auto status` reads `off on this Mac`, until a person
// runs `auto on`. (`setup` runs in this process, with the user database's home injected: run as a child it would
// refuse the temporary home, as it must.)
//
// The test asserts on the agent's real label, imported from auto.ts, AND on the literal prefix `dev.dreamteamer.`:
// no plist whose name starts with it under the temporary home's Library/LaunchAgents, and no `bootstrap` of a label
// with that prefix in the stand-in launchctl's log, so a renamed label cannot keep it green. The stand-in refuses
// every bootstrap and never calls the real launchctl; the real domain is only read (`launchctl print`), for this
// workspace's agent label.
//
// Everything runs on a temporary home; the workspace is a fresh `dreamteamer init` with the packed package installed.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { macOnly, sandbox, sandboxed, cleanupSandboxes, syntheticStore, FROZEN, type Sandbox } from "./helpers.ts"
import { agentLabel, AGENT_LABEL_PREFIX } from "../lib/voiceMemos/auto.ts"
import { setup } from "../lib/voiceMemos/setup.ts"
import { pinnedSha256 } from "../lib/voiceMemos/engine.ts"
import { launchAgents, layout, workspaceKey, LEGACY } from "../lib/voiceMemos/paths.ts"
import { virginWorkspace, installPacked, closure, run, cleanup } from "../../../tests/helpers/workspace.ts"

after(cleanupSandboxes)
after(cleanup)

/** The literal prefix every job of the package's family carries: the agent's and the helper's. */
const FAMILY = "dev.dreamteamer."

interface Standin {
  dir: string
  /** each call's arguments, a bootstrap's with the plist's Label appended */
  calls(): string[][]
}

/** A launchctl first on PATH that logs every call, refuses every bootstrap, and never reaches the real one. */
function recordingLaunchctl(sb: Sandbox): Standin {
  const dir = path.join(sb.dir, "standin-bin")
  fs.mkdirSync(dir, { recursive: true })
  const log = path.join(sb.dir, "launchctl.log")
  fs.writeFileSync(log, "")
  const script = `#!${process.execPath}
// a stand-in launchctl (test/default-off.test.ts): logs, refuses every bootstrap, never calls the real one
const fs = require("node:fs")
const { spawnSync } = require("node:child_process")
const args = process.argv.slice(2)
let label = ""
if (args[0] === "bootstrap" && args[2]) {
  const r = spawnSync("/usr/bin/plutil", ["-extract", "Label", "raw", "-o", "-", args[2]], { encoding: "utf8" })
  label = (r.stdout || "").trim()
}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(label ? [...args, label] : args) + "\\n")
if (args[0] === "bootstrap") { process.stderr.write("stand-in launchctl: refused\\n"); process.exit(5) }
if (args[0] === "print") { process.stderr.write("Could not find service\\n"); process.exit(113) }
process.exit(0)
`
  fs.writeFileSync(path.join(dir, "launchctl"), script, { mode: 0o755 })
  return {
    dir,
    calls: () =>
      fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map(l => JSON.parse(l)),
  }
}

/** The installed package's `auto status`, from the workspace, on the temporary home. */
function autoStatusOf(root: string, env: Record<string, string>) {
  const auto = path.join(
    root,
    "node_modules",
    "@dreamteamer",
    "connectors-macos",
    "dist",
    "lib",
    "voiceMemos",
    "auto.js"
  )
  return spawnSync(process.execPath, [auto, "status"], {
    cwd: root,
    env: { ...env, DT_WORKSPACE: root },
    encoding: "utf8",
    timeout: 60_000,
  })
}

/** Nothing of the family is loaded or written: the plist folder, the stand-in's log, the real domain (read only). */
function assertOff(sb: Sandbox, ctl: Standin, root: string, env: Record<string, string>, when: string) {
  const agents = launchAgents(sb.home)
  const plists = fs.existsSync(agents) ? fs.readdirSync(agents).filter(n => n.startsWith(FAMILY)) : []
  assert.deepEqual(plists, [], `${when}: a plist of the family under the temporary home's LaunchAgents`)
  const boots = ctl.calls().filter(c => c[0] === "bootstrap")
  assert.deepEqual(
    boots.filter(c => c.some(a => a.startsWith(FAMILY) || a.includes(AGENT_LABEL_PREFIX))),
    [],
    `${when}: a bootstrap of a label of the family`
  )
  assert.deepEqual(boots, [], `${when}: a bootstrap at all`)
  const label = agentLabel(workspaceKey(root))
  assert.ok(label.startsWith(FAMILY), "the agent's label left the family: this test would not see it")
  const real = spawnSync("/bin/launchctl", ["print", `gui/${process.getuid?.()}/${label}`], { stdio: "ignore" })
  assert.notEqual(real.status, 0, `${when}: this workspace's agent is loaded in the real domain`)
  const st = autoStatusOf(root, env)
  assert.equal(st.status, 0, `${when}: auto status: ${st.stdout}${st.stderr}`)
  assert.match(st.stdout, /^automatic intake: off on this Mac; the agent is not loaded$/m, `${when}: ${st.stdout}`)
}

/** `setup` as a person runs it in a terminal, every word refused, on the temporary home. */
async function setupHere(sb: Sandbox, root: string, env: Record<string, string>) {
  let text = ""
  const sinkOf = { write: (c: unknown) => ((text += String(c)), true) }
  const code = await setup({
    root,
    home: sb.home,
    env,
    platform: "darwin",
    tty: { in: true, out: true },
    ask: async () => "no",
    out: sinkOf,
    err: sinkOf,
    userHome: () => sb.home,
    pinned: pinnedSha256(),
    shipped: FROZEN.binary,
    retireNow: true,
  })
  return { code, text }
}

describe("line 25: automatic intake is off until a person runs auto on", { skip: macOnly }, () => {
  test("line 25: a fresh install, dt compile, dt doctor, setup, setup over a 0.2.0 helper, then a reinstall over the installed copy: no agent plist, no bootstrap, auto status off", async () => {
    const sb = sandbox()
    syntheticStore(sb.home)
    const ctl = recordingLaunchctl(sb)
    const env = sandboxed({ ...sb.env, PATH: `${ctl.dir}:${sb.env.PATH}` })
    const root = virginWorkspace()
    installPacked(root, [...closure("connectors-macos")])
    for (const args of [["compile"], ["doctor"]]) {
      const r = run(root, args, env)
      assert.ok(r.status === 0 || args[0] === "doctor", `dt ${args.join(" ")}: ${r.stdout}\n${r.stderr}`)
    }
    assertOff(sb, ctl, root, env, "after the install")
    const first = await setupHere(sb, root, env)
    assert.equal(first.code, 0, first.text)
    assert.ok(fs.existsSync(layout(sb.home).helper), "setup placed no helper")
    assertOff(sb, ctl, root, env, "after setup")
    // a 0.2.0 helper at its default path: setup over it, every word refused
    fs.mkdirSync(path.dirname(LEGACY.helper(sb.home)), { recursive: true })
    fs.writeFileSync(LEGACY.helper(sb.home), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const over = await setupHere(sb, root, env)
    assert.equal(over.code, 0, over.text)
    assert.match(over.text, /an earlier helper/)
    assertOff(sb, ctl, root, env, "after setup over a 0.2.0 helper")
    installPacked(root, [...closure("connectors-macos")])
    const again = run(root, ["compile"], env)
    assert.equal(again.status, 0, `${again.stdout}\n${again.stderr}`)
    assertOff(sb, ctl, root, env, "after the reinstall")
  })
})
