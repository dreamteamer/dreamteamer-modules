// CONNECTORS-MACOS 0.4.0: the frozen helper's screenshots verb (decision 15 of cr-modules-020: one helper, two
// verbs, granted once; the rules of revision 5 of the first design, section 8.2, "The screenshots verb").
//
// The verb copies, into C/export/<job>/, each regular file at the top level of the Desktop that macOS marked as a
// screenshot (com.apple.metadata:kMDItemIsScreenCapture, true, read from the open file), that is an image under
// 50 MB, and was born inside a window of at most 24 hours within the last 14 days. It opens the Desktop once, by
// handle, never through a link, reads nothing below it, and reads the screenshot location setting only to refuse,
// as text. Everything runs on the logic variant against a synthetic home (--test-home), with the setting given by
// --test-location (the variant never reads the real one) and its pause points held by --test-pause; the shipped
// binary is started only with arguments that name no job.
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import {
  FROZEN,
  macOnly,
  sandbox,
  sandboxed,
  cleanupSandboxes,
  startHelper,
  buildLogicVariant,
  copyHelper,
  cOf,
  census,
  hashTree,
  sha256,
  syntheticStore,
  tempDir,
  type Sandbox,
} from "./helpers.ts"

after(cleanupSandboxes)

/** The mark macOS writes on a screenshot (measured on macOS 26.6: a binary property list holding true). */
const MARK = "com.apple.metadata:kMDItemIsScreenCapture"
const TRUE_PLIST = "62706C697374303009080000000000000101000000000000000100000000000000000000000000000009"
const FALSE_PLIST = "62706C697374303008080000000000000101000000000000000100000000000000000000000000000009"
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HOUR = 3600_000
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")

let shots = 0
/** A PNG with distinct bytes; marked as a screenshot unless `mark` is false (no mark) or "false" (marked false). */
function shot(
  file: string,
  { mark = true as boolean | "false", bytes }: { mark?: boolean | "false"; bytes?: Buffer } = {}
) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes ?? Buffer.concat([PNG, Buffer.from(`shot ${++shots} ${file}`)]))
  if (mark) {
    const r = spawnSync("xattr", ["-wx", MARK, mark === "false" ? FALSE_PLIST : TRUE_PLIST, file], { encoding: "utf8" })
    assert.equal(r.status, 0, r.stderr)
  }
  return file
}
/** Make a file look born `ms` ago: setting its modification time before its birth moves the birth back (APFS). */
function bornAgo(file: string, ms: number) {
  const t = new Date(Date.now() - ms)
  fs.utimesSync(file, t, t)
  assert.ok(Math.abs(fs.statSync(file).birthtimeMs - t.getTime()) < 2000, "the birth time did not move")
}

let jobs = 0
interface Shots {
  status: number | null
  stdout: string
  result: Record<string, any> | null
  job: string
  copied: string[]
}
/** The variant's screenshots verb on `sb`'s home; the window defaults to the last hour and the next half hour. */
function screenshots(sb: Sandbox, args: string[] = [], o: { from?: string; to?: string; location?: string } = {}) {
  const job = `s-${process.pid}-${++jobs}`
  const window = ["--from", o.from ?? iso(Date.now() - HOUR), "--to", o.to ?? iso(Date.now() + HOUR / 2)]
  const r = startHelper(
    buildLogicVariant(),
    [
      "screenshots",
      "--job",
      job,
      ...window,
      ...args,
      "--test-home",
      sb.home,
      ...(o.location === undefined ? [] : ["--test-location", o.location]),
    ],
    sandboxed({ ...sb.env })
  )
  return read(sb, job, r)
}
function read(sb: Sandbox, job: string, r: { status: number | null; stdout: string }): Shots {
  const file = path.join(cOf(sb.home), "run", `${job}.json`)
  const result = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null
  const dir = path.join(cOf(sb.home), "export", job)
  const copied = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
  return { status: r.status, stdout: r.stdout, result, job, copied }
}
/** A home with the parent of C and an empty Desktop. */
function home(): { sb: Sandbox; desk: string } {
  const sb = sandbox()
  fs.mkdirSync(path.join(sb.home, "Library", "Application Support"), { recursive: true })
  const desk = path.join(sb.home, "Desktop")
  fs.mkdirSync(desk)
  return { sb, desk }
}

describe("the screenshots verb, on the logic variant", { skip: macOnly }, () => {
  let sb: Sandbox
  let desk: string
  before(() => ({ sb, desk } = home()))

  test("a marked screenshot at the top level, born in the window, is copied whole, with its sha256; the Desktop is unchanged", () => {
    const one = shot(path.join(desk, "Screenshot 2026-12-10 at 09.30.00.png"))
    const before = hashTree(desk)
    const r = screenshots(sb)
    assert.equal(r.status, 0, r.stdout)
    assert.equal(r.result?.outcome, "ok")
    assert.deepEqual(r.copied, [path.basename(one)])
    assert.equal(sha256(path.join(cOf(sb.home), "export", r.job, path.basename(one))), sha256(one))
    assert.deepEqual(
      r.result?.copied.map((c: { name: string; sha256: string }) => [c.name, c.sha256]),
      [[path.basename(one), sha256(one)]]
    )
    assert.deepEqual(hashTree(desk), before, "a file of the Desktop changed")
    fs.rmSync(one)
  })

  test("only what macOS marked a screenshot: no mark, a mark of false, and a marked file that is no image are left, counted, and never named", () => {
    const sbx = home()
    const plain = shot(path.join(sbx.desk, "Screenshot lookalike.png"), { mark: false })
    const no = shot(path.join(sbx.desk, "Screenshot marked false.png"), { mark: "false" })
    const sqlite = shot(path.join(sbx.desk, "Screenshot db.png"), {
      bytes: Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(64)]),
    })
    const big = shot(path.join(sbx.desk, "Screenshot big.png"))
    fs.truncateSync(big, 51 * 1024 * 1024)
    const good = shot(path.join(sbx.desk, "Captura de pantalla 2026-12-10 a las 9.30.00.png"))
    const r = screenshots(sbx.sb)
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(r.copied, [path.basename(good)], "a name in another language is a screenshot by its mark")
    assert.deepEqual(r.result?.skipped, { "not-a-screenshot": 2, "not-an-image": 2 })
    const said = fs.readFileSync(path.join(cOf(sbx.sb.home), "run", `${r.job}.json`), "utf8")
    for (const f of [plain, no, sqlite, big]) assert.ok(!said.includes(path.basename(f)), `the result names ${f}`)
  })

  test("the window: 24 hours copies the shot inside it and not one an hour outside it", () => {
    const sbx = home()
    const inside = shot(path.join(sbx.desk, "Screenshot inside.png"))
    bornAgo(inside, 2 * HOUR)
    const outside = shot(path.join(sbx.desk, "Screenshot outside.png"))
    bornAgo(outside, 25 * HOUR)
    const now = Date.now()
    const r = screenshots(sbx.sb, [], { from: iso(now - 24 * HOUR), to: iso(now) })
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(r.copied, [path.basename(inside)])
    assert.deepEqual(r.result?.skipped, { "outside-window": 1 })
  })

  test("a window over 24 hours, from over 14 days back, to over an hour ahead, or ending before it starts opens nothing", () => {
    const sbx = home()
    shot(path.join(sbx.desk, "Screenshot.png"))
    const pauses = tempDir("dt-shots-pause-")
    fs.writeFileSync(path.join(pauses, "desktop-opened.want"), "")
    fs.writeFileSync(path.join(pauses, "desktop-opened.go"), "")
    const now = Date.now()
    for (const [from, to] of [
      [now - 25 * HOUR - 60_000, now - 60_000],
      [now - 15 * 24 * HOUR, now - 15 * 24 * HOUR + HOUR],
      [now, now + 2 * HOUR],
      [now - HOUR, now - 2 * HOUR],
    ]) {
      const r = screenshots(sbx.sb, ["--test-pause", pauses], { from: iso(from), to: iso(to) })
      assert.equal(r.status, 0, r.stdout)
      assert.equal(r.result?.outcome, "window-out-of-bounds", `${iso(from)} → ${iso(to)}`)
      assert.deepEqual(r.copied, [])
      assert.ok(!fs.existsSync(path.join(pauses, "desktop-opened.held")), "the Desktop was opened")
    }
  })

  test("--skip takes bare file names only: anything else refuses the call before anything is opened; a skipped name is not copied", () => {
    const sbx = home()
    const one = shot(path.join(sbx.desk, "Screenshot one.png"))
    const two = shot(path.join(sbx.desk, "Screenshot two.png"))
    const pauses = tempDir("dt-shots-pause-")
    fs.writeFileSync(path.join(pauses, "desktop-opened.want"), "")
    fs.writeFileSync(path.join(pauses, "desktop-opened.go"), "")
    for (const bad of ["../x", "a/b", ".hidden", "", ".", ".."]) {
      const r = screenshots(sbx.sb, ["--skip", bad, "--test-pause", pauses])
      assert.ok(
        !fs.existsSync(path.join(pauses, "desktop-opened.held")),
        "the Desktop was opened before --skip was checked"
      )
      assert.equal(r.status, 2, `--skip ${JSON.stringify(bad)}: ${r.stdout}`)
      assert.equal(JSON.parse(r.stdout).outcome, "bad-argument")
      assert.deepEqual(r.copied, [])
    }
    for (const [from, to] of [
      ["yesterday", iso(Date.now())],
      [iso(Date.now() - HOUR), "2026-13-40T99:00:00Z"],
      [iso(Date.now() - HOUR), String(Date.now())],
    ]) {
      const job = `s-${process.pid}-${++jobs}`
      const r = startHelper(
        buildLogicVariant(),
        ["screenshots", "--job", job, "--from", from, "--to", to, "--test-home", sbx.sb.home],
        sandboxed({ ...sbx.sb.env })
      )
      assert.equal(r.status, 2, `${from} → ${to}: ${r.stdout}`)
      assert.equal(JSON.parse(r.stdout).outcome, "bad-argument")
    }
    const r = screenshots(sbx.sb, ["--skip", path.basename(one)])
    assert.deepEqual(r.copied, [path.basename(two)])
    assert.deepEqual(r.result?.skipped, { skipped: 1 })
  })

  test("the location setting only refuses, as text: unset or the Desktop's own path copies; any other place, there or not, gets one answer and is never opened", () => {
    const sbx = home()
    const one = shot(path.join(sbx.desk, "Screenshot.png"))
    const h = sbx.sb.home
    for (const ok of [undefined, "~/Desktop", "~/Desktop/", `${h}/Desktop`, `${h}/Desktop/`]) {
      const r = screenshots(sbx.sb, [], { location: ok })
      assert.deepEqual(r.copied, [path.basename(one)], `location ${ok}`)
    }
    // places that exist, each holding a marked shot dated inside the window, and places that do not
    const docs = path.dirname(shot(path.join(h, "Documents", "Taxes", "Screenshot.png")))
    const pics = path.dirname(shot(path.join(h, "Pictures", "Screenshot.png")))
    const sub = path.dirname(shot(path.join(sbx.desk, "sub", "Screenshot.png")))
    const lib = path.dirname(
      shot(path.join(h, "Pictures", "Photos Library.photoslibrary", "originals", "Screenshot.png"))
    )
    const answers = new Set<string>()
    for (const bad of [
      docs,
      pics,
      sub,
      lib,
      "/tmp",
      `${h}/Documents/missing`,
      "/net/nowhere",
      "",
      "Desktop",
      `${h}/./Desktop`,
    ]) {
      const r = screenshots(sbx.sb, [], { location: bad })
      assert.deepEqual(r.copied, [], `location ${bad} copied`)
      answers.add(JSON.stringify({ ...r.result, job: "" }))
    }
    assert.equal(answers.size, 1, `the answers differ:\n${[...answers].join("\n")}`)
    assert.equal(JSON.parse([...answers][0]).outcome, "source-out-of-bounds")
    // a subfolder of the Desktop is never read, even with the setting at the Desktop: top level only
    const r = screenshots(sbx.sb)
    assert.deepEqual(r.copied, [path.basename(one)])
    assert.deepEqual(r.result?.skipped, { "not-a-plain-file": 1 })
  })

  test("top level only: a shot in a subfolder or inside a package is not copied; the folder itself is passed over unread", () => {
    const sbx = home()
    shot(path.join(sbx.desk, "Folder", "Screenshot.png"))
    shot(path.join(sbx.desk, "Things.photoslibrary", "Screenshot.png"))
    shot(path.join(sbx.desk, "Tool.app", "Contents", "Screenshot.png"))
    const top = shot(path.join(sbx.desk, "Screenshot top.png"))
    const r = screenshots(sbx.sb)
    assert.deepEqual(r.copied, [path.basename(top)])
    assert.deepEqual(r.result?.skipped, { "not-a-plain-file": 3 })
  })

  test("a link named like a screenshot, to a database elsewhere or to a marked shot, and a file with a second hard link, are not copied", () => {
    const sbx = home()
    const elsewhere = tempDir("dt-shots-elsewhere-")
    const db = path.join(elsewhere, "chat.db")
    fs.writeFileSync(db, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(64)]))
    const marked = shot(path.join(elsewhere, "Screenshot elsewhere.png"))
    fs.symlinkSync(db, path.join(sbx.desk, "Screenshot db.png"))
    fs.symlinkSync(marked, path.join(sbx.desk, "Screenshot linked.png"))
    const twice = shot(path.join(sbx.desk, "Screenshot twice.png"))
    fs.linkSync(twice, path.join(elsewhere, "second name.png"))
    const r = screenshots(sbx.sb)
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(r.copied, [])
    assert.deepEqual(r.result?.skipped, { "not-a-plain-file": 3 })
  })

  test("the Desktop itself a link: source-out-of-bounds, and nothing written", () => {
    const sbx = home()
    const target = tempDir("dt-shots-target-")
    shot(path.join(target, "Screenshot.png"))
    fs.rmdirSync(sbx.desk)
    fs.symlinkSync(target, sbx.desk)
    const r = screenshots(sbx.sb)
    assert.equal(r.result?.outcome, "source-out-of-bounds")
    assert.deepEqual(r.copied, [])
  })

  test("the Desktop swapped for a link after it was opened: what is copied comes from the folder that was opened", async () => {
    const sbx = home()
    const original = shot(path.join(sbx.desk, "Screenshot original.png"))
    const decoy = tempDir("dt-shots-decoy-")
    const decoys = [shot(path.join(decoy, "Screenshot decoy.png")), shot(path.join(decoy, "Screenshot original.png"))]
    const pauses = tempDir("dt-shots-pause-")
    const r = await held(sbx.sb, pauses, "desktop-opened", () => {
      fs.renameSync(sbx.desk, path.join(sbx.sb.home, "Desktop moved"))
      fs.symlinkSync(decoy, sbx.desk)
    })
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(r.copied, [path.basename(original)])
    const got = sha256(path.join(cOf(sbx.sb.home), "export", r.job, path.basename(original)))
    assert.equal(got, sha256(path.join(sbx.sb.home, "Desktop moved", path.basename(original))))
    for (const d of decoys) assert.notEqual(got, sha256(d), "a file of the link's target was copied")
  })

  test("a shot swapped for a link between its check and its open is refused", async () => {
    const sbx = home()
    const file = shot(path.join(sbx.desk, "Screenshot.png"))
    const elsewhere = tempDir("dt-shots-swap-")
    const marked = shot(path.join(elsewhere, "Screenshot.png"))
    const pauses = tempDir("dt-shots-pause-")
    const r = await held(sbx.sb, pauses, "file-checked", () => {
      fs.rmSync(file)
      fs.symlinkSync(marked, file)
    })
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(r.copied, [])
    assert.deepEqual(r.result?.skipped, { "not-a-plain-file": 1 })
  })

  test("a shot born before the window and changed since is not copied: the window is the birth time, not the change", () => {
    const sbx = home()
    const old = shot(path.join(sbx.desk, "Screenshot old, edited.png"))
    bornAgo(old, 30 * HOUR)
    const now = new Date()
    fs.utimesSync(old, now, now)
    assert.ok(Date.now() - fs.statSync(old).birthtimeMs > 29 * HOUR, "the birth time moved with the change")
    const r = screenshots(sbx.sb)
    assert.deepEqual(r.copied, [])
    assert.deepEqual(r.result?.skipped, { "outside-window": 1 })
  })

  test("a location setting naming a FIFO answers at once: its path is never opened", () => {
    const sbx = home()
    shot(path.join(sbx.desk, "Screenshot.png"))
    const fifo = path.join(tempDir("dt-shots-fifo-"), "trap")
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0)
    const started = Date.now()
    const r = screenshots(sbx.sb, [], { location: fifo })
    assert.notEqual(r.status, null, "the helper blocked opening the FIFO")
    assert.ok(Date.now() - started < 20_000, "the helper waited on the FIFO")
    assert.equal(r.result?.outcome, "source-out-of-bounds")
  })

  test("the job's folder swapped for a link after the helper made it: every shot still lands inside C", async () => {
    const sbx = home()
    const shots = [0, 1, 2].map(i => shot(path.join(sbx.desk, `Screenshot ${i}.png`)))
    const outside = tempDir("dt-shots-outside-")
    const pauses = tempDir("dt-shots-pause-")
    const exportDir = path.join(cOf(sbx.sb.home), "export")
    const r = await held(sbx.sb, pauses, "job-folder-made", job => {
      fs.renameSync(path.join(exportDir, job), path.join(exportDir, `${job}-moved`))
      fs.symlinkSync(outside, path.join(exportDir, job))
    })
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(fs.readdirSync(outside), [], "a copy was written through the link")
    assert.deepEqual(
      fs.readdirSync(path.join(exportDir, `${r.job}-moved`)).sort(),
      shots.map(f => path.basename(f)).sort()
    )
  })

  test("run/ swapped for a link before the answer is written: the answer lands in the folder the helper opened", async () => {
    const sbx = home()
    shot(path.join(sbx.desk, "Screenshot.png"))
    const outside = tempDir("dt-shots-outside-")
    const pauses = tempDir("dt-shots-pause-")
    const c = cOf(sbx.sb.home)
    const r = await held(sbx.sb, pauses, "answering", () => {
      fs.renameSync(path.join(c, "run"), path.join(c, "run-moved"))
      fs.symlinkSync(outside, path.join(c, "run"))
    })
    assert.equal(r.status, 0, r.stdout)
    assert.deepEqual(fs.readdirSync(outside), [], "the answer was written through the link")
    assert.ok(fs.existsSync(path.join(c, "run-moved", `${r.job}.json`)), "the answer is not in the opened run/")
  })

  test("run/ swapped for a link to a folder outside C before the planted-link check: no name from outside C is said", async () => {
    const sbx = home()
    shot(path.join(sbx.desk, "Screenshot.png"))
    const outside = tempDir("dt-shots-outside-")
    fs.symlinkSync("/etc/hosts", path.join(outside, "name-from-outside-c"))
    const pauses = tempDir("dt-shots-pause-")
    const c = cOf(sbx.sb.home)
    fs.mkdirSync(path.join(c, "run"), { recursive: true })
    const r = await held(sbx.sb, pauses, "folders-held", () => {
      fs.renameSync(path.join(c, "run"), path.join(c, "run-moved"))
      fs.symlinkSync(outside, path.join(c, "run"))
    })
    const answer = fs.readFileSync(path.join(c, "run-moved", `${r.job}.json`), "utf8")
    assert.ok(!(r.stdout + answer).includes("name-from-outside-c"), "a name from outside C was said")
    assert.equal(JSON.parse(answer).outcome, "ok")
  })

  test("export: the job's folder swapped for a link after it was made: the memo's audio still lands inside C", async () => {
    const sbx = home()
    syntheticStore(sbx.sb.home)
    const outside = tempDir("dt-shots-outside-")
    const pauses = tempDir("dt-shots-pause-")
    const exportDir = path.join(cOf(sbx.sb.home), "export")
    const r = await held(
      sbx.sb,
      pauses,
      "job-folder-made",
      job => {
        fs.renameSync(path.join(exportDir, job), path.join(exportDir, `${job}-moved`))
        fs.symlinkSync(outside, path.join(exportDir, job))
      },
      ["export", "--folder", "Meetings", "--id", "M-ONE"]
    )
    assert.equal(r.result?.outcome, "ok", r.stdout)
    assert.deepEqual(fs.readdirSync(outside), [], "the audio was written through the link")
    assert.deepEqual(fs.readdirSync(path.join(exportDir, `${r.job}-moved`)), ["M-ONE.m4a"])
  })

  test("the census: the helper writes only its result and the images under C/export/<job>/, each a top-level Desktop file born in the window", () => {
    const sbx = home()
    const a = shot(path.join(sbx.desk, "Screenshot a.png"))
    const b = shot(path.join(sbx.desk, "Screenshot b.png"))
    bornAgo(b, 3 * HOUR)
    shot(path.join(sbx.desk, "Folder", "Screenshot c.png"))
    shot(path.join(sbx.desk, "Screenshot plain.png"), { mark: false })
    const deskBefore = hashTree(sbx.desk)
    const homeBefore = census(sbx.sb.home).filter(p => !p.startsWith(path.join("Library", "Application Support") + "/"))
    const r = screenshots(sbx.sb)
    assert.equal(r.result?.outcome, "ok", r.stdout)
    const c = census(cOf(sbx.sb.home))
    assert.deepEqual(
      c.filter(f => !["run/", "tmp/", "export/", `run/${r.job}.json`, `export/${r.job}/`].includes(f)),
      [`export/${r.job}/${path.basename(a)}`]
    )
    assert.deepEqual(hashTree(sbx.desk), deskBefore)
    assert.deepEqual(
      census(sbx.sb.home).filter(p => !p.startsWith(path.join("Library", "Application Support") + "/")),
      homeBefore,
      "the helper wrote outside C"
    )
    const born = new Date(r.result?.window.from).getTime()
    for (const name of r.copied) {
      const src = path.join(sbx.desk, name)
      assert.ok(fs.lstatSync(src).isFile() && fs.statSync(src).birthtimeMs >= born)
      assert.equal(sha256(path.join(cOf(sbx.sb.home), "export", r.job, name)), sha256(src))
    }
  })
})

/** Start the variant held at `point`, run `act` while it waits, then let it go and read its answer. */
async function held(
  sb: Sandbox,
  pauses: string,
  point: string,
  act: (job: string) => void,
  verb: string[] = ["screenshots", "--from", iso(Date.now() - HOUR), "--to", iso(Date.now() + HOUR / 2)]
): Promise<Shots> {
  const job = `s-${process.pid}-${++jobs}`
  fs.writeFileSync(path.join(pauses, `${point}.want`), "")
  const child = spawn(
    buildLogicVariant(),
    [verb[0], "--job", job, ...verb.slice(1), "--test-home", sb.home, "--test-pause", pauses],
    { env: { PATH: process.env.PATH ?? "", ...sandboxed({ ...sb.env }) } }
  )
  let stdout = ""
  child.stdout.on("data", d => (stdout += d))
  const exited = new Promise<number | null>(resolve => child.on("exit", code => resolve(code)))
  const deadline = Date.now() + 15_000
  while (!fs.existsSync(path.join(pauses, `${point}.held`))) {
    assert.ok(Date.now() < deadline, `the helper never reached ${point}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  act(job)
  fs.writeFileSync(path.join(pauses, `${point}.go`), "")
  return read(sb, job, { status: await exited, stdout })
}

test("main.swift reads the screenshot setting once, by its domain and key, and no other preference or the environment", () => {
  const source = fs.readFileSync(FROZEN.source, "utf8")
  assert.equal(source.match(/CFPreferences/g)?.length, 1, "CFPreferences is used other than once")
  assert.match(source, /CFPreferencesCopyAppValue\("location" as CFString, "com\.apple\.screencapture" as CFString\)/)
  for (const banned of ["UserDefaults", "getenv", "ProcessInfo", "NSMetadata", "MDQuery", "MDItemCreate", "MDItemCopy"])
    assert.ok(!source.includes(banned), `main.swift uses ${banned}`)
  // the mark is read from the open file, never by a second lookup by path
  assert.match(source, /fgetxattr\(fd, SCREENSHOT_MARK/)
  assert.ok(!/[^f]getxattr\(/.test(source), "an extended attribute is read by path")
  assert.match(source, /openat\(homefd, "Desktop", O_RDONLY \| O_DIRECTORY \| O_NOFOLLOW\)/)
})

describe("the shipped binary knows the verb", { skip: macOnly }, () => {
  test("screenshots with no job is a bad argument (exit 2), not an unknown verb; a sixth verb is refused", () => {
    const helper = copyHelper(FROZEN.binary)
    const r = startHelper(helper, ["screenshots"])
    assert.equal(r.status, 2, r.stdout)
    assert.deepEqual([JSON.parse(r.stdout).outcome, JSON.parse(r.stdout).reason], ["bad-argument", "--job is missing"])
    const other = startHelper(helper, ["copy"])
    assert.equal(JSON.parse(other.stdout).reason, "unknown verb")
    for (const flag of ["--test-location", "--test-pause"]) {
      const t = startHelper(helper, ["screenshots", flag, "/x"])
      assert.equal(JSON.parse(t.stdout).reason, "unknown flag", `${flag} is in the shipped binary`)
    }
  })
})

describe("the store read in memory, on the logic variant", { skip: macOnly }, () => {
  const walRows = (db: string, rows: string[]) => {
    const r = spawnSync("sqlite3", [db, ".dbconfig no_ckpt_on_close on", "PRAGMA journal_mode=WAL;", ...rows], {
      encoding: "utf8",
    })
    assert.equal(r.status, 0, r.stderr)
  }
  const appleNow = () => Math.floor(Date.now() / 1000) - 978307200

  test("a memo whose row is only in the write-ahead log is listed; the helper writes no copy and creates no file outside C", async () => {
    const { sb } = home()
    const { store } = syntheticStore(sb.home)
    const db = path.join(store, "CloudRecordings.db")
    walRows(db, [
      `INSERT INTO ZCLOUDRECORDING VALUES('M-WAL',${appleNow() - 300},3,'only in the log','M-WAL.m4a',1,NULL);`,
    ])
    assert.ok(fs.statSync(`${db}-wal`).size > 32, "the row did not stay in the log")
    const storeBefore = hashTree(store)
    // tmp/ swapped for a link once the folders are held: the read writes nothing there, or anywhere
    const outside = tempDir("dt-store-outside-")
    const pauses = tempDir("dt-store-pause-")
    const c = cOf(sb.home)
    fs.mkdirSync(path.join(c, "tmp"), { recursive: true })
    const r = await held(
      sb,
      pauses,
      "folders-held",
      () => {
        fs.renameSync(path.join(c, "tmp"), path.join(c, "tmp-moved"))
        fs.symlinkSync(outside, path.join(c, "tmp"))
      },
      ["list", "--folder", "Meetings"]
    )
    assert.equal(r.result?.outcome, "ok", r.stdout)
    const ids = (r.result?.memos ?? []).map((m: { id: string }) => m.id)
    assert.ok(ids.includes("M-WAL"), `the log's row is not listed: ${ids.join(", ")}`)
    assert.ok(ids.includes("M-ONE"), "the database's own rows are not listed")
    assert.deepEqual(fs.readdirSync(outside), [], "a file was created through the swapped tmp/")
    assert.deepEqual(fs.readdirSync(path.join(c, "tmp-moved")), [], "a database copy was written")
    assert.deepEqual(hashTree(store), storeBefore, "a file of the store changed")
  })

  test("a log whose last frame is torn is read up to its last whole transaction", () => {
    const { sb } = home()
    const { store } = syntheticStore(sb.home)
    const db = path.join(store, "CloudRecordings.db")
    walRows(db, [
      `INSERT INTO ZCLOUDRECORDING VALUES('M-FIRST',${appleNow() - 300},3,'first','M-FIRST.m4a',1,NULL);`,
      `INSERT INTO ZCLOUDRECORDING VALUES('M-TORN',${appleNow() - 200},3,'second','M-TORN.m4a',1,NULL);`,
    ])
    const wal = `${db}-wal`
    fs.truncateSync(wal, fs.statSync(wal).size - 100)
    const job = `s-${process.pid}-${++jobs}`
    const r = startHelper(
      buildLogicVariant(),
      ["list", "--job", job, "--folder", "Meetings", "--test-home", sb.home],
      sandboxed({ ...sb.env })
    )
    const result = read(sb, job, r).result
    assert.equal(result?.outcome, "ok", r.stdout)
    const ids = (result?.memos ?? []).map((m: { id: string }) => m.id)
    assert.ok(ids.includes("M-FIRST") && !ids.includes("M-TORN"), ids.join(", "))
  })
})

describe("a bad argument on the logic variant", { skip: macOnly }, () => {
  test("writes its answer under the test home, never under the real one", () => {
    const { sb } = home()
    const run = path.join(cOf(sb.home), "run")
    fs.mkdirSync(run, { recursive: true })
    const job = `s-${process.pid}-${++jobs}`
    const r = startHelper(
      buildLogicVariant(),
      ["screenshots", "--job", job, "--from", "yesterday", "--to", iso(Date.now()), "--test-home", sb.home],
      sandboxed({ ...sb.env })
    )
    assert.equal(r.status, 2, r.stdout)
    const answer = JSON.parse(fs.readFileSync(path.join(run, `${job}.json`), "utf8"))
    assert.equal(answer.outcome, "bad-argument")
  })
})

describe("the store read in memory: round 3 of the code review", { skip: macOnly }, () => {
  const appleNow = () => Math.floor(Date.now() / 1000) - 978307200
  const sql = (db: string, ...statements: string[]) => {
    const r = spawnSync("sqlite3", [db, ".dbconfig no_ckpt_on_close on", ...statements], { encoding: "utf8" })
    assert.equal(r.status, 0, r.stderr)
  }
  const row = (id: string, ago: number) =>
    `INSERT INTO ZCLOUDRECORDING VALUES('${id}',${appleNow() - ago},3,'${id.toLowerCase()}','${id}.m4a',1,NULL);`
  const list = (sb: Sandbox) => {
    const job = `s-${process.pid}-${++jobs}`
    const started = Date.now()
    const r = startHelper(
      buildLogicVariant(),
      ["list", "--job", job, "--folder", "Meetings", "--test-home", sb.home],
      sandboxed({ ...sb.env })
    )
    const result = read(sb, job, r).result
    return { r, result, ids: (result?.memos ?? []).map((m: { id: string }) => m.id), ms: Date.now() - started }
  }

  test("a database copy an earlier build left in tmp/ is swept by the next run", () => {
    const { sb } = home()
    syntheticStore(sb.home)
    const left = path.join(cOf(sb.home), "tmp", "j-old")
    fs.mkdirSync(left, { recursive: true })
    fs.writeFileSync(path.join(left, "CloudRecordings.db"), "every title")
    const { result } = list(sb)
    assert.equal(result?.outcome, "ok")
    assert.deepEqual(fs.readdirSync(path.join(cOf(sb.home), "tmp")), [], "the leftover copy is still in tmp/")
  })

  test("a log naming a page past any database's size is not followed: the helper answers at once and allocates nothing for it", () => {
    const { sb } = home()
    const { store } = syntheticStore(sb.home)
    const db = path.join(store, "CloudRecordings.db")
    sql(db, "PRAGMA journal_mode=WAL;", row("M-LOGGED", 300))
    // the log's one frame renamed to page 4294967295 with a commit size of 4294967295, its checksums made good again
    const wal = fs.readFileSync(`${db}-wal`)
    const big = wal.readUInt32BE(0) === 0x377f0683
    const pageSize = wal.readUInt32BE(8)
    const word = (b: Buffer, i: number) => (big ? b.readUInt32BE(i) : b.readUInt32LE(i))
    let s0 = wal.readUInt32BE(24)
    let s1 = wal.readUInt32BE(28)
    const sum = (from: number, to: number) => {
      for (let i = from; i < to; i += 8) {
        s0 = (s0 + word(wal, i) + s1) >>> 0
        s1 = (s1 + word(wal, i + 4) + s0) >>> 0
      }
    }
    for (let at = 32; at + 24 + pageSize <= wal.length; at += 24 + pageSize) {
      wal.writeUInt32BE(0xffffffff, at)
      if (wal.readUInt32BE(at + 4) !== 0) wal.writeUInt32BE(0xffffffff, at + 4)
      sum(at, at + 8)
      sum(at + 24, at + 24 + pageSize)
      wal.writeUInt32BE(s0, at + 16)
      wal.writeUInt32BE(s1, at + 20)
    }
    fs.writeFileSync(`${db}-wal`, wal)
    const { result, ids, ms } = list(sb)
    assert.equal(result?.outcome, "ok")
    assert.ok(ms < 20_000, `the helper took ${ms} ms`)
    assert.ok(ids.includes("M-ONE") && !ids.includes("M-LOGGED"), ids.join(", "))
  })

  test("a checkpoint that restarts the log between the database's read and the log's: the helper reads again and misses no change", async () => {
    const { sb } = home()
    const { store } = syntheticStore(sb.home)
    const db = path.join(store, "CloudRecordings.db")
    // rows enough for several pages, so the change below and the next memo land on different pages
    const filler = Array.from(
      { length: 200 },
      (_, i) => `INSERT INTO ZCLOUDRECORDING VALUES('F-${i}',${appleNow() - 9000},3,'${"x".repeat(120)}',NULL,3,NULL);`
    )
    sql(db, ...filler)
    // committed before the run, in the log only: M-ONE moved to Recently Deleted
    sql(
      db,
      "PRAGMA journal_mode=WAL;",
      `UPDATE ZCLOUDRECORDING SET ZEVICTIONDATE=${appleNow()} WHERE ZUNIQUEID='M-ONE';`
    )
    const pauses = tempDir("dt-store-pause-")
    const r = await held(
      sb,
      pauses,
      "store-read",
      () => sql(db, "PRAGMA wal_checkpoint(TRUNCATE);", row("M-NEW", 100)),
      ["list", "--folder", "Meetings"]
    )
    assert.equal(r.result?.outcome, "ok", r.stdout)
    const ids = (r.result?.memos ?? []).map((m: { id: string }) => m.id)
    assert.ok(!ids.includes("M-ONE"), `a change committed before the run is missing: ${ids.join(", ")}`)
    assert.ok(ids.includes("M-NEW"), ids.join(", "))
  })
})
