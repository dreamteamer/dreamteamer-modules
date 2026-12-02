// An engine that holds a collection's `description` and `use_when` to 160 characters together
// reports, in `dt check`, every collection of a package published before the cap. A fixture that
// installs such a package ON PURPOSE — the "before" of an upgrade — is as clean as it can be when
// those are its only violations; on an older engine the same check exits 0.
export function cleanButForTheLineCap(r: { status: number | null; stdout: string }): boolean {
  if (r.status === 0) return true
  // a violation's reason is the indented line under its `✖ <file>` line
  const reasons = r.stdout.split("\n").filter(l => /^ {4}\S/.test(l))
  return r.status === 1 && reasons.length > 0 && reasons.every(l => /characters together, over 160/.test(l))
}
