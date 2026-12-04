// A child process of the agent's tests (test/auto.test.ts): `auto on` with its gate exactly as shipped — the
// terminal read from process.stdin and process.stdout, the typed word read from stdin — and everything past the gate
// pointed at the temporary home: the account's home is the test home (a child cannot be given another), the
// baseline's helper is the logic variant behind the stand-in launcher, the hardware id is a stand-in.
//
//   node auto-gate-child.ts '<json>'    { root, home, env, program, pinned, hardware, takeOver? }
//     → exits with auto on's code; its lines on stdout and stderr
import { autoOn } from "../lib/voiceMemos/auto.ts"
import { directLauncher } from "./launchers.ts"

const o = JSON.parse(process.argv[2])
process.exitCode = await autoOn({
  root: o.root,
  home: o.home,
  env: o.env,
  takeOver: !!o.takeOver,
  launcher: directLauncher({ program: o.program, home: o.home, env: o.env }),
  pinned: o.pinned,
  hardware: () => o.hardware,
  model: () => "Mac15,3",
  userHome: () => o.home,
})
