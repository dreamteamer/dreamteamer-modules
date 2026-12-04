// @dreamteamer/connectors-macos — the engine extension entry (API 1): the module's one setup unit, and nothing
// else. The copy itself is `dt-voice-memos` (the step, the agent's tick, setup); this is how `dt doctor` and
// `dt status` report the placed helper, the folder, the last read, automatic intake, the intake Mac and the spool,
// through the one contract every module speaks. The unit only reads.
import { SETUP_UNIT } from "./voiceMemosSetup.ts"

export const apiVersion = 1

export default function activate() {
  return { setup: [SETUP_UNIT] }
}
