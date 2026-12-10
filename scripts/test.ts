#!/usr/bin/env node
// The test runner. Zero dependencies — it collects the files and hands them to `node --test`.
//
// ⚠ WHY A SCRIPT AND NOT A GLOB IN package.json. `node --test "tests/*.test.mjs"` expands the
// pattern only on Node 22+; on Node 20 the argument is a literal path and the run dies with
// `Could not find '…/tests/*.test.mjs'` — exit 1, no tests run, and a matrix row that is red for a
// reason nothing about this package explains. Measured in CI on 2026-09-09: node 22 green, node 20
// red on that line alone. The engine declares `engines.node >= 20`, so 20 is a version consumers
// actually run and dropping it from the matrix would have hidden the problem rather than fixed it.
//
//   node scripts/test.ts                  every suite
//   node scripts/test.ts --only=leak      just the files whose path contains "leak"
//   node scripts/test.ts --module=users   tests/ (the repo-wide checks) + modules/users — a release
//   node scripts/test.ts --shard=2/4      the second of four balanced shards (scripts/test-files.ts)
//   node scripts/test.ts --list           print the selected files and run nothing
//   node scripts/test.ts --needs-browser  print true when a selected file drives Chromium, else false
//   node scripts/test.ts --concurrency=3  files run at once (default: every CPU, at least 2)
//
// ⚠ WHY AN EXPLICIT CONCURRENCY. `node --test` defaults to availableParallelism() - 1, and a private
// repo's GitHub runner has 2 vCPUs — so CI ran ONE file at a time: the sum of the top-level test
// durations (674 s) was the whole run (725 s), node 20, run 41100010853. Most of these files wait on
// git, npm and dt subprocesses rather than burning CPU, so two at a time on two cores is not a loss.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ROOT, collect, forModule, needsBrowser, shard } from "./test-files.ts"

const arg = (name: string) =>
  process.argv
    .slice(2)
    .find(a => a.startsWith(`--${name}=`))
    ?.slice(name.length + 3)
const only = arg("only")
const mod = arg("module")
const shardArg = arg("shard")
const list = process.argv.includes("--list")
const browserQuery = process.argv.includes("--needs-browser")
const concurrency = Number(arg("concurrency") ?? Math.max(2, os.availableParallelism()))

let files = collect()
if (mod) files = forModule(files, mod)
if (only) files = files.filter(f => f.includes(only))
if (shardArg) {
  const m = /^(\d+)\/(\d+)$/.exec(shardArg)
  if (!m) {
    console.error(`--shard takes <index>/<total>, e.g. --shard=2/4 — got ${shardArg}`)
    process.exit(1)
  }
  files = shard(files, Number(m[1]), Number(m[2]))
}

// ⚠ A pin that matches nothing passes vacuously, which is the one outcome to avoid in a runner that
// derives its own input: an empty list makes `node --test` exit 0 having run nothing.
if (!files.length) {
  const why = [only && `--only=${only}`, mod && `--module=${mod}`, shardArg && `--shard=${shardArg}`]
    .filter(Boolean)
    .join(" ")
  console.error(why ? `no test files match ${why}` : "no test files found — the collector is broken, not the suite")
  process.exit(1)
}

if (list) {
  console.log(files.join("\n"))
  process.exit(0)
}
if (browserQuery) {
  console.log(String(files.some(f => needsBrowser(f))))
  process.exit(0)
}

if (!Number.isInteger(concurrency) || concurrency < 1) {
  console.error(`--concurrency takes a positive integer — got ${arg("concurrency")}`)
  process.exit(1)
}

// Every module's build first, once (scripts/build.ts): a suite that packs or installs a module ships its dist/,
// and a sibling imported by package name resolves through its exports to dist/. Once and before any file runs,
// because the build deletes dist/ before writing it; the suites pack with --ignore-scripts so no prepack
// rebuilds a dist/ that another file is reading.
const built = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build.ts")], { stdio: "inherit", cwd: ROOT })
if (built.status !== 0) {
  console.error("✖ the build failed — the suites run the built modules and cannot start without them")
  process.exit(built.status ?? 1)
}

// The .env read gate (cr-dt-012): no first-party package's shipped source opens .env itself. A file scan, so it
// runs on every invocation, before any suite; its own test (cr-dt-012-p-env-read-gate) plants a package that does.
const gate = spawnSync(process.execPath, [path.join(ROOT, "scripts", "check-env-reads.ts")], {
  stdio: "inherit",
  cwd: ROOT,
})
if (gate.status !== 0) {
  console.error("✖ the .env read gate failed (above) — a package reads .env itself instead of through the engine")
  process.exit(gate.status ?? 1)
}

// ⚠ ONE TEMPORARY HOME PER RUN (cr-dt-012). The engine reads a user env file under the home folder
// (`~/.config/dreamteamer/env`, `%APPDATA%\dreamteamer\env`), under every workspace's own `.env`. A suite run with
// a person's home would read their keys into every fixture, and a test that writes a key would change them. So
// HOME, USERPROFILE and APPDATA name one fresh folder, exported as DT_TEST_HOME, removed after the run whatever
// it did; `tests/helpers/tempHome.ts` is the check a test makes before it reaches the engine's env reader.
// npm's cache stays where it was, so installs from it keep working offline.
const testHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dtm-test-home-")))
const homeEnv = {
  HOME: testHome,
  USERPROFILE: testHome,
  APPDATA: path.join(testHome, "AppData", "Roaming"),
  DT_TEST_HOME: testHome,
  npm_config_cache: process.env.npm_config_cache || path.join(os.homedir(), ".npm"),
}
// The tools a test borrows from the person's home keep pointing there: Playwright's browsers (rnd's prototype
// harness launches the build installed under the home) and npx's cache (where `npx playwright-core install` put
// playwright-core, found as `<home>/.npm/_npx`). A link in the temp home, never a copy; removing the home removes
// the link only. Without them the harness's held-out tests cancel on a machine that has the browser.
const realHome = os.homedir()
const realBrowsers =
  process.platform === "darwin"
    ? path.join(realHome, "Library", "Caches", "ms-playwright")
    : process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA ?? path.join(realHome, "AppData", "Local"), "ms-playwright")
      : path.join(process.env.XDG_CACHE_HOME ?? path.join(realHome, ".cache"), "ms-playwright")
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(realBrowsers))
  Object.assign(homeEnv, { PLAYWRIGHT_BROWSERS_PATH: realBrowsers })
const realNpx = path.join(realHome, ".npm", "_npx")
if (fs.existsSync(realNpx)) {
  fs.mkdirSync(path.join(testHome, ".npm"), { recursive: true })
  fs.symlinkSync(realNpx, path.join(testHome, ".npm", "_npx"), "dir")
}
const removeHome = () => fs.rmSync(testHome, { recursive: true, force: true })
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    removeHome()
    process.exit(130)
  })

console.log(
  `${files.length} test files, ${concurrency} at a time${shardArg ? `, shard ${shardArg}` : ""}${mod ? `, module ${mod}` : ""}`
)
const r = spawnSync(process.execPath, ["--test", `--test-concurrency=${concurrency}`, ...files], {
  stdio: "inherit",
  cwd: ROOT,
  env: { ...process.env, ...homeEnv, ...(mod ? { DT_RELEASE_MODULE: mod } : {}) },
})
removeHome()
process.exit(r.status ?? 1)
