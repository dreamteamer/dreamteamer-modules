// THE TEMPORARY HOME OF A TEST RUN (cr-dt-012). Since the engine reads a user env file under the home folder
// (`<home>/.config/dreamteamer/env`, `%APPDATA%\dreamteamer\env` on Windows), a test that reaches `layeredEnv`,
// `envContext` or `dt resolve` with a person's own home would read their keys, and one that writes a key would
// change them. `scripts/test.ts` points HOME, USERPROFILE and APPDATA at one fresh folder per run and exports it
// as DT_TEST_HOME; `assertTempHome()` is the check a test makes before it reaches the engine's env reader.
//
// It refuses a home that is the shared temporary folder itself (`os.tmpdir()`, where every run would meet the
// last run's user file) and the account's real home (read from the password database, not from HOME), and it
// refuses any home whose user file does not lie under DT_TEST_HOME.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const real = (p: string) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
const under = (child: string, parent: string) => {
  const rel = path.relative(real(parent), real(child))
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}

/** The user env file the engine reads for this environment: the same rule as the engine's `userEnvPath`. */
export function userEnvFileFor(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  const home = env.HOME || env.USERPROFILE || os.homedir()
  if (platform === "win32") return path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "dreamteamer", "env")
  return path.join(home, ".config", "dreamteamer", "env")
}

/** The account's own home folder, from the password database: what HOME names when no test changed it. */
export const accountHome = (): string => {
  try {
    return os.userInfo().homedir
  } catch {
    return ""
  }
}

/**
 * Fails unless the home `env` names is this run's temporary one: DT_TEST_HOME is set, the home is neither
 * `os.tmpdir()` nor the account's real home, and the user env file lies under DT_TEST_HOME.
 */
export function assertTempHome(env: NodeJS.ProcessEnv = process.env): string {
  const testHome = env.DT_TEST_HOME
  assert.ok(testHome, "DT_TEST_HOME is not set: run the suite through scripts/test.ts, which makes a temporary home")
  const home = env.HOME || env.USERPROFILE || ""
  assert.ok(home, "HOME is not set: the engine would fall back to the account's own home")
  assert.notEqual(
    real(home),
    real(os.tmpdir()),
    "HOME is the shared temporary folder: every run would share one user file"
  )
  const account = accountHome()
  if (account)
    assert.notEqual(real(home), real(account), "HOME is the account's real home: a test would read its user file")
  assert.notEqual(real(testHome), real(os.tmpdir()), "DT_TEST_HOME is the shared temporary folder itself")
  if (account) assert.ok(!under(account, testHome), "DT_TEST_HOME holds the account's real home")
  const file = userEnvFileFor(env)
  assert.ok(under(file, testHome), `the user env file ${file} is not under DT_TEST_HOME`)
  return file
}

/** A fresh home folder under DT_TEST_HOME, for a test that spawns the engine with a home of its own. */
export function tempHome(prefix = "home-"): string {
  const testHome = process.env.DT_TEST_HOME
  assert.ok(testHome, "DT_TEST_HOME is not set: run the suite through scripts/test.ts, which makes a temporary home")
  fs.mkdirSync(testHome, { recursive: true })
  return fs.realpathSync(fs.mkdtempSync(path.join(testHome, prefix)))
}

/** Write `text` as the user env file of the home `env` names, after checking it is a temporary one. */
export function writeUserEnv(text: string, env: NodeJS.ProcessEnv = process.env): string {
  const file = assertTempHome(env)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return file
}
