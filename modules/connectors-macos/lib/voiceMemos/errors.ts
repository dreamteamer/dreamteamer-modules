// One line for an error the package cannot go on from, never a path (acceptance line 10). An fs error's message
// names the path it failed on, and a path under the recordings inbox holds a memo's title (the inbox name is the
// title), so an error with an errno code is said by its code and its call only. Any other error is the package's
// own, and its first line is said (no message of the package holds a title).
export function errorLine(e: unknown): string {
  const x = e as { code?: unknown; syscall?: unknown; message?: unknown } | null
  if (x && typeof x === "object" && typeof x.code === "string" && /^E[A-Z0-9]+$/.test(x.code))
    return `${x.code}${typeof x.syscall === "string" ? ` (${x.syscall})` : ""}`
  return String(x && typeof x === "object" && typeof x.message === "string" ? x.message : e).split("\n")[0]
}
