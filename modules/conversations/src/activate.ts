// @dreamteamer/conversations — the engine extension entry: one verb, `dt conversations calls`.
import type { Workspace } from "dreamteamer"
import { bind, type Api } from "./engine.ts"
import { conversationsCommand, USAGE } from "./cli.ts"

export const apiVersion = 1

export default function activate(api: Api) {
  bind(api)
  return {
    commands: {
      conversations: { usage: USAGE, run: (ws: Workspace, argv: string[]) => conversationsCommand(ws, argv) },
    },
  }
}
