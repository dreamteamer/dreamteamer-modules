// @dreamteamer/notes — the engine extension entry: the verb `dt notes` and its doctor rows.
import type { ExtensionContext, Workspace } from "dreamteamer"
import { bind, type Api } from "./engine.ts"
import { notesCommand, USAGE } from "./cli.ts"
import { doctorNotes } from "./doctor.ts"

export const apiVersion = 1

export default function activate(api: Api) {
  bind(api)
  return {
    commands: { notes: { usage: USAGE, run: (ws: Workspace, argv: string[]) => notesCommand(ws, argv) } },
    doctor: (ctx: ExtensionContext) => doctorNotes(ctx.ws),
  }
}
