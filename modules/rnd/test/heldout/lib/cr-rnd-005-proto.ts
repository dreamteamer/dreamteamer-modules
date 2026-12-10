// The cr-rnd-005 held-out prototype (h7, h8, fix-h10): the smallest app the player's contract allows — two built screens,
// a store that snapshots and restores — with journeys that hold screenless system steps (system: true, a command, no
// screen). Records are held in memory and turned into journeys.js / meta.js by the package's own build(); the page
// exposes the exported data as window.__c5data so a test can tell which record step the player is on.
// Modelled on hp-fixture.ts. Written by the test writer, not the builder.
import path from "node:path"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { normalize } from "../../../lib/prototype/node/config.ts"
import { build } from "../../../lib/prototype/node/export.ts"
import type { Records } from "../../../lib/prototype/node/records.ts"
import { protoDir, put, js, BIN } from "./common.ts"

export const APP = "__c5"
export const PRODUCT = "rnd/products/northwind-portal"
export const CONFIG = {
  products: { [PRODUCT]: { key: "np" } },
  app: APP,
  registry: "public/app/screens/index.js",
  data: "public/app/data",
  playback: "public/app/demo/journeys",
}

/** the registry's screens, as Node sees them (title and stub only) — what coverageOf reads */
export const BY_KEY = { "np-home": { key: "np-home", title: "Home" }, "np-grant": { key: "np-grant", title: "Grant" } }

const INDEX = `<!doctype html>
<html lang="en" dir="ltr">
<head><meta charset="utf-8"><title>Northwind C5</title><link rel="stylesheet" href="./harness/harness.css"></head>
<body>
<script type="module" src="./app/main.js"></script>
</body>
</html>
`
const STATE = `let state = { grants: [], seq: 0 };
export const store = {
	loadFixture() { return true; },
	list: (kind) => (kind === 'grants' ? state.grants.map((g) => ({ ...g })) : []),
	act(name) { return { ok: false, reason: 'unknown ' + name }; },
	snapshot: () => JSON.parse(JSON.stringify(state)),
	restore(s) { state = JSON.parse(JSON.stringify(s)); },
	user: (id) => ({ id, name: 'Dana Oren' }),
};
const signedIn = {};
export const session = { set(portal, id) { signedIn[portal] = id; }, user: (portal) => signedIn[portal] };
`
const SCREENS = `const node = (tag, attrs, text) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.textContent = text; return n; };
export const screens = [
	{ key: 'np-home', portal: 'np', route: '/np/home', kind: 'page', title: 'Home', render: () => node('section', { 'data-demo': 'see-home' }, 'Your grants') },
	{ key: 'np-grant', portal: 'np', route: '/np/grant', kind: 'page', title: 'Grant', render: () => node('button', { 'data-demo': 'submit-grant', type: 'button' }, 'Submit') },
];
export const byKey = Object.fromEntries(screens.map((s) => [s.key, s]));
`
const MAIN = `import { store, session } from './state.js';
import { screens, byKey } from './screens/index.js';
import * as data from './data/journeys.js';
import * as player from '../harness/player.js';
import * as meta from '../harness/meta.js';
import { stubScreen } from '../harness/catalog.js';

const main = document.createElement('main'); document.body.prepend(main);
const listeners = new Set();
let cur = null;
const route = () => { const p = location.hash.slice(1).split('?')[0]; return screens.find((s) => s.route === p) || screens[0]; };
function renderAll() {
	const s = route(); cur = { screen: s };
	main.replaceChildren(s.stub ? stubScreen(s, null, {}) : s.render());
	for (const f of listeners) f();
}
const app = { store, session, screens, byKey, current: () => cur, onRender: (f) => { listeners.add(f); }, renderAll };
window.${APP} = app;
window.__c5data = data;
meta.init({ storageKey: 'c5', metaDefault: () => 'off' });
window.addEventListener('hashchange', renderAll);
renderAll();
player.init(app, { storageKey: 'c5', playbackBase: '../app/demo/journeys/', data, defaultUser: { np: 'U-dana' } });
`

const ref = (c: string, id: string) => `${c}/${id}`
/** a person step on a built screen, demonstrating a story */
export const personStep = (screen: string, story: string) => ({
  screen: ref("rnd/screens", screen),
  story: ref("rnd/user-stories", `2026-01-10--${story}`),
})
/** a screenless system step: system: true, a command, a caption, no screen */
export const screenlessStep = (command: string, caption: string) => ({ system: true, command, caption })

/** a screen record of another product, outside the prototype's scope (fix-h10): a step on it exports outOfScope */
export const outsideScreen = (id: string, name: string) => ({
  id,
  key: id,
  name,
  route: `/elsewhere/${id}`,
  product: "rnd/products/elsewhere-portal",
})

/** records for one product: its two screens, the stories named, and the journeys given as { key: steps };
 *  `extraScreens` adds screen records (default none) — fix-h10 adds one outside the prototype */
export function records(
  journeys: Record<string, Record<string, unknown>[]>,
  extraScreens: Record<string, unknown>[] = []
): Records {
  const storyJourneys = new Map<string, string[]>()
  for (const [k, steps] of Object.entries(journeys))
    for (const s of steps)
      if (typeof s.story === "string") {
        const list = storyJourneys.get(s.story) ?? []
        if (!list.includes(`rnd/user-journeys/${k}`)) list.push(`rnd/user-journeys/${k}`)
        storyJourneys.set(s.story, list)
      }
  const story = (key: string, screen: string) => {
    const id = `2026-01-10--${key}`
    return {
      id,
      key,
      name: `As Dana I ${key.replace(/-/g, " ")}`,
      screen: ref("rnd/screens", screen),
      journeys: storyJourneys.get(ref("rnd/user-stories", id)) ?? [],
    }
  }
  return {
    products: [{ id: "northwind-portal", name: "Northwind portal" }],
    screens: [
      { id: "np-home", key: "np-home", name: "Home", route: "/np/home", product: PRODUCT },
      { id: "np-grant", key: "np-grant", name: "Grant", route: "/np/grant", product: PRODUCT },
      ...extraScreens,
    ],
    stories: [story("see-home", "np-home"), story("submit-grant", "np-grant")],
    personas: [],
    questions: [],
    journeys: Object.entries(journeys).map(([key, steps]) => ({
      id: key,
      key,
      name: key.replace(/-/g, " "),
      products: [PRODUCT],
      steps,
    })),
    descriptors: {},
    dropped: {},
  } as unknown as Records
}

/** Build the prototype into a fresh temp folder: each journey gets a playback module of matching length (empty
 *  steps). → { dir, result, playback } where `result` is build()'s whole answer (errors and warnings included). */
export async function buildProto(
  journeys: Record<string, Record<string, unknown>[]>,
  { extraScreens = [] as Record<string, unknown>[] } = {}
) {
  const { dir } = protoDir("c5")
  put(dir, "harness.config.mjs", `export default ${js(CONFIG)};\n`)
  put(dir, "package.json", '{"name":"northwind-c5","private":true,"type":"module"}\n')
  put(dir, "public/index.html", INDEX)
  const v = spawnSync(process.execPath, [BIN, "vendor"], { cwd: dir, encoding: "utf8", timeout: 60_000 })
  if (v.status !== 0) throw new Error(`c5: vendor exited ${v.status}\n${v.stdout}${v.stderr}`)
  put(dir, "public/app/state.js", STATE)
  put(dir, "public/app/screens/index.js", SCREENS)
  put(dir, "public/app/main.js", MAIN)
  const playback: Record<string, any> = {}
  for (const [k, steps] of Object.entries(journeys)) {
    const f = put(
      dir,
      `public/app/demo/journeys/${k}.js`,
      `export default { key: '${k}', steps: [${steps.map(() => "{}").join(", ")}] };\n`
    )
    playback[k] = (await import(`${pathToFileURL(f).href}?c5=${Date.now()}`)).default
  }
  const result = build(normalize(CONFIG, dir), records(journeys, extraScreens), { playback })
  if (result.errors.length) throw new Error(`c5: build failed\n${result.errors.join("\n")}`)
  put(dir, "public/app/data/journeys.js", result.journeysJs)
  put(dir, "public/app/data/meta.js", result.metaJs)
  return { dir: path.resolve(dir), result, playback }
}
