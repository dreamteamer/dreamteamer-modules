// The personal marker (spec 9.7). A memo whose title is personal is never exported by this package: only its count
// is printed. A title is personal when, after NFC normalisation and the removal of leading White_Space and Cf
// characters, it begins with the marker under Unicode default case folding. The marker defaults to `Personal`, is
// set with VOICE_MEMOS_PERSONAL_MARKER. It lives here, in node, not in the helper, so it can change without a new
// grant. The setting is read as VOICE_MEMOS_FOLDER is (folder.ts): the process's own variable when it holds a value
// (an empty or blank export is unset, ENV D4), then the engine's layers, this workspace's .env and then the user
// file, where a line that sets it empty is refused; `auto on` records it in auto.json for the agent, which cannot
// read .env, and the step, `auto status` and `setup` say when the two differ.
import { envFileSetting } from "./folder.ts"
import { NoEngine } from "./layers.ts"

export const MARKER_SETTING = "VOICE_MEMOS_PERSONAL_MARKER"
export const DEFAULT_MARKER = "Personal"

const LEADING = /^[\p{White_Space}\p{Cf}]+/u

/**
 * Default case folding, as far as JavaScript reaches it: upper then lower case maps the full foldings that grow a
 * string (ß → ss, the ligatures) the way case folding does, and NFC before and after keeps a decomposed spelling
 * equal to its composed one. The dotless ı (U+0131) is the one letter that round trip moves and folding does not
 * (ı → I → i): it is kept apart and folds to itself (test-stage finding: `ıstanbul` matched `ISTANBUL`).
 */
const DOTLESS_I = "\u0131"
const fold = (s: string) =>
  s
    .normalize("NFC")
    .split(DOTLESS_I)
    .map(piece => piece.toUpperCase().toLowerCase())
    .join(DOTLESS_I)
    .normalize("NFC")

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

const EMPTY = `the personal marker (${MARKER_SETTING}) cannot be empty`

/**
 * The marker: the process's own variable when it holds a value, else the engine's layers (this workspace's .env,
 * then the user file), else `Personal`. A layer's setting of nothing or spaces only is refused (it would make every
 * title personal or none).
 */
export function personalMarker(
  env: Record<string, string | undefined> = process.env,
  root: string | null | undefined = null
): string {
  // the process's own value counts only when it holds something: an empty or blank export is unset, as the engine
  // reads every key (cr-dt-012, ENV D4), and the layers below answer
  const own = env[MARKER_SETTING]
  if (own !== undefined && own.trim() !== "") return own
  const line = envFileSetting(root, MARKER_SETTING)
  if (line === undefined) return DEFAULT_MARKER
  if (line === null) throw new Error(EMPTY)
  return line
}

/** The marker when it can be read; null for an empty one (the step and `auto on` refuse that themselves). With no
 *  engine to read the workspace's layers it throws NoEngine: a marker that could not be read is never a null. */
export function markerOrNull(env: Record<string, string | undefined>, root: string | null | undefined): string | null {
  try {
    return personalMarker(env, root)
  } catch (e) {
    if (e instanceof NoEngine) throw e
    return null
  }
}

/**
 * The count-free line when the agent leaves out another marker than the setting says (spec 23.4's line, for the
 * marker: the agent cannot read .env, so `auto on` recorded it in auto.json); null when they agree or either is none.
 */
export function markerMismatch(agentMarker: unknown, setting: string | null): string | null {
  if (typeof agentMarker !== "string" || setting === null) return null
  if (agentMarker.normalize("NFC") === setting.normalize("NFC")) return null
  return `automatic intake leaves out titles starting with ${JSON.stringify(agentMarker)}; .env says ${JSON.stringify(setting)}: npx dt-voice-memos auto on, to change it`
}
