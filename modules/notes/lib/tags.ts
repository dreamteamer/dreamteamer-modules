// The tags the sync owns on a recording's Note, worked out from the Note itself. Every other tag is a person's. Pure.
import type { Fields } from "./import.ts"

export const OWNED = ["voice-memo", "recording", "matched", "solo", "transcribed", "speakers-named", "summarized"]

export function ownTags(f: Fields): string[] {
  if (!f.audio) return []
  return [
    /\.(m4a|qta)$/i.test(String(f.original_file ?? f.audio)) ? "voice-memo" : "recording",
    ...((f.conversations ?? []).length ? ["matched"] : f.sync?.match === "solo" ? ["solo"] : []),
    ...(f.transcription === "done" ? ["transcribed"] : []),
    ...(Object.keys(f.speakers ?? {}).length ? ["speakers-named"] : []),
    ...(String(f.recap ?? "").trim() ? ["summarized"] : []),
  ]
}

/** The whole `tags` list to write, a person's first and in their order, or null when it is already so. */
export function tagsFor(f: Fields): string[] | null {
  if (!f.audio) return null
  const have: string[] = f.tags ?? []
  const want = [...have.filter(t => !OWNED.includes(t)), ...ownTags(f)]
  return want.length === have.length && want.every(t => have.includes(t)) ? null : want
}
