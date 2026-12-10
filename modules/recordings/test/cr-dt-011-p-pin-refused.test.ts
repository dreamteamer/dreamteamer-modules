// cr-dt-011-p-pin-refused: a model fetched at another revision, a file with another sha256, or an archive of
// another size is refused, and nothing is left at the model path. The cases live in
// transcribing-recordings/test_downloads.py (stdlib unittest), served by a local fixture server on 127.0.0.1
// with tiny synthetic files: never the network, never a real model. downloads.py is stdlib only on purpose,
// so a bare python3 runs it without the skill's venv.
//
// ⚠ A missing python3 FAILS here rather than skipping, as engines.test.ts does: a skipped file is green
// everywhere and tested nowhere.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "transcribing-recordings")
const PY = process.env.PYTHON || "python3"

test("cr-dt-011 p-pin-refused: each fetch takes only the pinned bytes, and a refusal leaves the model path empty", () => {
  const r = spawnSync(PY, ["-B", "-m", "unittest", "-v", "test_downloads"], { cwd: HERE, encoding: "utf8" })
  assert.ok(!r.error, `${PY} did not start (${(r.error as any)?.code}) — the download cases need a python3 on PATH`)
  assert.equal(r.status, 0, r.stderr)
  const ran = /Ran (\d+) tests?/.exec(r.stderr)
  assert.ok(
    ran && Number(ran[1]) >= 16,
    `expected the whole download suite to run, got: ${ran?.[0] ?? r.stderr.slice(-400)}`
  )
  assert.doesNotMatch(r.stderr, /skipped/i, "no case may skip")
  for (const name of [
    "test_another_commit_is_refused_and_leaves_nothing",
    "test_a_file_with_another_sha256_is_refused_and_leaves_nothing",
    "test_an_archive_of_another_size_is_refused_and_leaves_nothing",
    "test_an_archive_the_source_does_not_serve_is_refused",
  ]) {
    // a case's own lines run from its header to the next case's; the fetch's progress lines sit between
    const own = r.stderr.split(/\n(?=test_\w+ \()/).find(s => s.startsWith(`${name} (`))
    assert.ok(own, `${name} did not run`)
    assert.match(own.trim(), /\nok$|\.\.\. ok$/, `${name} did not pass: ${own}`)
  }
})
