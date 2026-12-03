// What the package reads out of three system tools' output, as pure functions over text (the fixtures under
// test/fixtures/ are Task 0's captures): afinfo's length of an audio file, launchctl's print-disabled list (the
// Login Items switch of section 18), and ioreg's IOPlatformUUID (the Mac's hardware id of 11.1).

/** `estimated duration: 3.000000 sec` → 3; null when afinfo printed no length. */
export function afinfoDuration(text: string): number | null {
  const m = /^\s*estimated duration:\s*([0-9]+(?:\.[0-9]+)?)\s*sec\b/m.exec(text)
  return m ? Number(m[1]) : null
}

/** Each `"<label>" => enabled|disabled` line of `launchctl print-disabled gui/<uid>`, in order. */
export function printDisabled(text: string): { label: string; disabled: boolean }[] {
  const rows: { label: string; disabled: boolean }[] = []
  for (const line of text.split("\n")) {
    const m = /^\s*"([^"]+)"\s*=>\s*(enabled|disabled|true|false)\s*$/.exec(line)
    if (m) rows.push({ label: m[1], disabled: m[2] === "disabled" || m[2] === "true" })
  }
  return rows
}

/** The `"IOPlatformUUID" = "XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"` value of `ioreg -rd1 -c IOPlatformExpertDevice`. */
export function ioregPlatformUUID(text: string): string | null {
  const m =
    /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})"/.exec(text)
  return m ? m[1].toUpperCase() : null
}
