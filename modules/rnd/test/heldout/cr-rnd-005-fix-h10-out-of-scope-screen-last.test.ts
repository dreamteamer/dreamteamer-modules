// HELD-OUT (cr-rnd-005-fix-h10-out-of-scope-screen-last): an out-of-scope step that HAS a screen still plays when
// nothing playable follows it — the fix for screenless steps keeps today's path for it (the plan's global constraint).
// np-oos-last is [person step on np-home, a step on a screen outside the prototype]; np-oos-only is [one step on a
// screen outside the prototype]. Each such step is exported outOfScope with a warning, its screen set, not screenless.
// In the player: play(np-oos-last, 1), as the deep link step=2 calls it, returns true and the player is on step 2 of
// 2, outOfScope, the record step's screen non-null, no nothing-to-play toast; then Stop; then Play in the guide of
// np-oos-only starts the player on step 1 of 1 with no nothing-to-play toast. No page error and no console.error.
// Needs Chromium: it FAILS rather than skips when none resolves. Written by the test writer, not the builder.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { chromium, browserNoise } from "../../lib/prototype/node/devdep.ts"
import { serve } from "../../lib/prototype/node/serve.ts"
import { loadConfig } from "../../lib/prototype/node/config.ts"
import { buildProto, personStep, outsideScreen, APP } from "./lib/cr-rnd-005-proto.ts"
import { cleanup } from "./lib/common.ts"

declare const document: any, window: any

after(cleanup)

const LAST = "np-oos-last"
const ONLY = "np-oos-only"
const OUTSIDE = "np-elsewhere"
const outsideStep = () => ({ screen: `rnd/screens/${OUTSIDE}`, caption: "Happens on a screen outside this prototype" })
const JOURNEYS = {
  [LAST]: [personStep("np-home", "see-home"), outsideStep()],
  [ONLY]: [outsideStep()],
}
/** the nothing-to-play toast's text, as the plan's label words it */
const NOTHING = /Nothing to play/i

describe("held-out fix-h10: an out-of-scope step with a screen still plays when nothing playable follows it", () => {
  let proto: Awaited<ReturnType<typeof buildProto>>, srv: any, browser: any, page: any
  const errors: string[] = []
  before(async () => {
    await chromium() // throws, failing the suite, when no Chromium resolves
    proto = await buildProto(JOURNEYS, { extraScreens: [outsideScreen(OUTSIDE, "Elsewhere")] })
    const c = await loadConfig(proto.dir)
    const pw = await chromium(proto.dir)
    srv = await serve(c)
    browser = await pw.launch()
    page = await browser.newPage()
    page.on("pageerror", (e: Error) => errors.push(`pageerror: ${e.message}`))
    page.on("console", (m: any) => {
      if (m.type() === "error" && !browserNoise(m)) errors.push(`console.error: ${m.text()}`)
    })
    await page.goto(`${srv.base}#/`)
    await page.waitForFunction((app: string) => !!window[app]?.demo, APP, { timeout: 15000 })
  })
  after(async () => {
    await browser?.close()
    srv?.stop()
  })

  /** the player's state, the record step it is on (and that step's screen and flags), and the toasts shown */
  const where = () =>
    page.evaluate((app: string) => {
      const st = window[app].demo.state()
      const j = st ? window.__c5data.journeys.find((x: any) => x.key === st.journey) : null
      const rec = j ? j.steps[st.step - 1] : null
      return {
        state: st ? { journey: st.journey, step: st.step, of: st.of, outOfScope: st.outOfScope } : null,
        stepScreen: rec ? rec.screen : undefined,
        stepScreenless: rec ? (rec.screenless ?? false) : undefined,
        toasts: [...document.querySelectorAll(".harness-toast")].map((t: any) => t.textContent),
        guideOpen: !!document.querySelector("dialog.demo-guide[open]"),
      }
    }, APP)
  const clearToasts = () =>
    page.evaluate(() => document.querySelectorAll(".harness-toast").forEach((t: any) => t.remove()))

  test("the export: each step on the outside screen is outOfScope with its screen set, not screenless, and warned", () => {
    const { result } = proto
    assert.deepEqual(result.errors, [])
    for (const [key, n] of [
      [LAST, 2],
      [ONLY, 1],
    ] as const) {
      const j = result.journeys.journeys.find((x: any) => x.key === key)
      assert.ok(j, `${key} is not kept`)
      assert.equal(j.steps.length, n, key)
      const s = j.steps[n - 1]
      assert.strictEqual(s.outOfScope, true, `${key} step ${n}: ${JSON.stringify(s)}`)
      assert.notStrictEqual(s.screen, null, `${key} step ${n}: ${JSON.stringify(s)}`)
      assert.ok(s.screen, `${key} step ${n}: ${JSON.stringify(s)}`)
      assert.ok(s.screenless !== true, `${key} step ${n}: ${JSON.stringify(s)}`)
      const warned = result.warnings.filter(
        (w: string) => w.includes(`rnd/user-journeys/${key} step ${n}`) && /outside the prototype/.test(w)
      )
      assert.equal(
        warned.length,
        1,
        `no outside-the-prototype warning for ${key} step ${n}: ${JSON.stringify(result.warnings)}`
      )
    }
    const first = result.journeys.journeys.find((x: any) => x.key === LAST).steps[0]
    assert.ok(!first.outOfScope, `np-oos-last step 1 should play: ${JSON.stringify(first)}`)
  })

  test("play(np-oos-last, 1), as the deep link step=2 calls it, returns true: step 2 of 2, outOfScope, screen set, no nothing-to-play toast", async () => {
    await clearToasts()
    const r = await page.evaluate(
      async ({ app, key }: { app: string; key: string }) => {
        try {
          return { ok: true, r: await window[app].demo.play(key, 1) }
        } catch (e) {
          return { ok: false, threw: String(e?.stack || e) }
        }
      },
      { app: APP, key: LAST }
    )
    await page.waitForTimeout(500)
    const w = await where()
    console.log(`fix-h10 play(${LAST}, 1): ${JSON.stringify({ call: r, ...w })}`)
    assert.ok(r.ok, `play threw: ${r.threw}`)
    assert.strictEqual(r.r, true, `play returned ${JSON.stringify(r.r)}: ${JSON.stringify(w)}`)
    assert.ok(w.state, `no player state: ${JSON.stringify(w)}`)
    assert.equal(w.state.journey, LAST, JSON.stringify(w))
    assert.equal(w.state.step, 2, JSON.stringify(w))
    assert.equal(w.state.of, 2, JSON.stringify(w))
    assert.strictEqual(w.state.outOfScope, true, JSON.stringify(w))
    assert.ok(w.stepScreen != null, `the record step's screen is null: ${JSON.stringify(w)}`)
    assert.deepEqual(
      w.toasts.filter((t: string) => NOTHING.test(t)),
      [],
      `a nothing-to-play toast: ${JSON.stringify(w.toasts)}`
    )
  })

  test("Stop, then Play in np-oos-only's guide starts the player on step 1 of 1, no nothing-to-play toast", async () => {
    await page.evaluate((app: string) => window[app].demo.stop(), APP)
    await page.waitForFunction((app: string) => window[app].demo.state() == null, APP, { timeout: 3000 })
    await page.evaluate(({ app, key }: { app: string; key: string }) => window[app].demo.openGuide("journey", key), {
      app: APP,
      key: ONLY,
    })
    await page.waitForSelector('dialog.demo-guide [data-demo="guide-play"]', { timeout: 4000 })
    await clearToasts()
    await page.click('dialog.demo-guide [data-demo="guide-play"]')
    await page
      .waitForFunction((app: string) => window[app].demo.state() != null, APP, { timeout: 3000 })
      .catch(() => {})
    await page.waitForTimeout(300)
    const w = await where()
    console.log(`fix-h10 Play on ${ONLY}: ${JSON.stringify(w)}`)
    assert.ok(w.state, `Play did not start the player: ${JSON.stringify(w)}`)
    assert.equal(w.state.journey, ONLY, JSON.stringify(w))
    assert.equal(w.state.step, 1, JSON.stringify(w))
    assert.equal(w.state.of, 1, JSON.stringify(w))
    assert.deepEqual(
      w.toasts.filter((t: string) => NOTHING.test(t)),
      [],
      `a nothing-to-play toast: ${JSON.stringify(w.toasts)}`
    )
    await page.evaluate((app: string) => window[app].demo.stop(), APP)
  })

  test("no page error and no console.error through the whole run", () => {
    assert.deepEqual(errors, [])
  })
})
