// The personal marker (spec 9.7). A memo whose title is personal is never exported by this package: only its count
// is printed. A title is personal when, after NFC normalisation and the removal of leading White_Space and Cf
// characters, it begins with the marker under Unicode default case folding. The marker defaults to `Personal`, is
// set with VOICE_MEMOS_PERSONAL_MARKER, and cannot be empty. It lives here, in node, not in the helper, so it can
// change without a new grant.

export const MARKER_SETTING = "VOICE_MEMOS_PERSONAL_MARKER"
export const DEFAULT_MARKER = "Personal"

const LEADING = /^[\p{White_Space}\p{Cf}]+/u

/**
 * Default case folding, as far as JavaScript reaches it: upper then lower case maps the full foldings that grow a
 * string (ß → ss, the ligatures) the way case folding does, and NFC before and after keeps a decomposed spelling
 * equal to its composed one.
 */
const fold = (s: string) => s.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC")

/** Whether `title` starts with `marker` (9.7); throws on an empty marker. */
export function isPersonal(title: string, marker: string): boolean {
  const m = fold(marker.normalize("NFC").replace(LEADING, ""))
  if (m.trim() === "") throw new Error(`the personal marker (${MARKER_SETTING}) cannot be empty`)
  return fold(
    String(title ?? "")
      .normalize("NFC")
      .replace(LEADING, "")
  ).startsWith(m)
}

/** The marker from the environment: the setting when it has more than spaces, else `Personal`; an empty one is refused. */
export function personalMarker(env: Record<string, string | undefined> = process.env): string {
  const v = env[MARKER_SETTING]
  if (v === undefined) return DEFAULT_MARKER
  if (v.trim() === "") throw new Error(`the personal marker (${MARKER_SETTING}) cannot be empty`)
  return v
}
