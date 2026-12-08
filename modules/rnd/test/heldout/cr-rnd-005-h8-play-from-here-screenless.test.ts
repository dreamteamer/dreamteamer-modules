// HELD-OUT (cr-rnd-005-h8-play-from-here-screenless): Play-from-here, Next and Prev never land on a screenless step.
// np-skip is [person step on np-home, screenless system step with a command, person step on np-grant]; np-ends-
// screenless is [person step on np-home, screenless system step]. In the player: the screenless step's row has no
// Play-from-here button; play(key, 1) (what the deep link ?demo=np-skip&step=2 calls) starts on step 3; Next from step
// 1 lands on step 3 and Prev from step 3 on step 1; play(key, last) on np-ends-screenless lands on a playable step or
// shows a stated message (either is accepted; the test prints which it saw), never throws and never renders a step with
// a null screen. Needs Chromium: it FAILS rather than skips when none resolves. Written by the test writer.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { chromium, browserNoise } from "../../lib/prototype/node/devdep.ts"
import { serve } from "../../lib/prototype/node/serve.ts"
import { loadConfig } from "../../lib/prototype/node/config.ts"
import { buildProto, screenlessStep, personStep, APP } from "./lib/cr-rnd-005-proto.ts"
import { cleanup } from "./lib/common.ts"

declare const document: any, window: any

after(cleanup)

const SKIP = "np-skip"
const ENDS = "np-ends-screenless"
const JOURNEYS = {
  [SKIP]: [
    personStep("np-home", "see-home"),
    screenlessStep("commands/grants/route", "Routes the application"),
    personStep("np-grant", "submit-grant"),
  ],
  [ENDS]: [personStep("np-home", "see-home"), screenlessStep("commands/grants/notify", "Notifies the officer")],
}

describe("held-out h8: Play-from-here, Next and Prev never land on a screenless step", () => {
  let proto: Awaited<ReturnType<typeof buildProto>>, srv: any, browser: any, page: any
  const errors: string[] = []
  before(async () => {
    await chromium() // throws, failing the suite, when no Chromium resolves
    proto = await buildProto(JOURNEYS)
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

  /** where the player is: its state, the record step it is on (and that step's screen), the screen drawn, the toasts */
  const where = () =>
    page.evaluate((app: string) => {
      const st = window[app].demo.state()
      const j = st ? window.__c5data.journeys.find((x: any) => x.key === st.journey) : null
      const rec = j ? j.steps[st.step - 1] : null
      return {
        step: st?.step ?? null,
        outOfScope: st?.outOfScope ?? null,
        stepScreen: rec ? rec.screen : undefined,
        at: window[app].current()?.screen?.key ?? null,
        toasts: [...document.querySelectorAll(".harness-toast")].map((t: any) => t.textContent),
      }
    }, APP)
  const call = (expr: string, key?: string, i?: number) =>
    page.evaluate(
      async ({ app, expr, key, i }: { app: string; expr: string; key: string; i: number }) => {
        try {
          const d = window[app].demo
          const r =
            expr === "play" ? await d.play(key, i) : expr === "next" ? d.next() : expr === "prev" ? d.prev() : d.stop()
          return { ok: true, r: r === undefined ? null : r }
        } catch (e) {
          return { ok: false, threw: String(e?.stack || e) }
        }
      },
      { app: APP, expr, key, i }
    )
  const settleOn = (step: number) =>
    page
      .waitForFunction(
        ({ app, step }: { app: string; step: number }) => window[app].demo.state()?.step === step,
        { app: APP, step },
        { timeout: 3000 }
      )
      .catch(() => {})

  test("the guide: the screenless step's row has no Play-from-here button; the person steps' rows do", async () => {
    await page.evaluate(({ app, key }: { app: string; key: string }) => window[app].demo.openGuide("journey", key), {
      app: APP,
      key: SKIP,
    })
    await page.waitForSelector("dialog.demo-guide .demo-steps li", { timeout: 4000 })
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll("dialog.demo-guide .demo-steps > li")].map((li: any) =>
        [...li.querySelectorAll("button")].some((b: any) => b.textContent.trim() === "Play from here")
      )
    )
    assert.deepEqual(rows, [true, false, true])
    await page.evaluate(() => document.querySelector("dialog.demo-guide")?.close())
  })

  test("play(np-skip, 1), as the deep link step=2 calls it, starts on step 3", async () => {
    const r = await call("play", SKIP, 1)
    assert.ok(r.ok, r.threw)
    await settleOn(3)
    const w = await where()
    assert.equal(w.step, 3, JSON.stringify(w))
    assert.equal(w.at, "np-grant", JSON.stringify(w))
    await call("stop")
  })

  test("Next from step 1 lands on step 3; Prev from step 3 lands on step 1", async () => {
    assert.ok((await call("play", SKIP, 0)).ok)
    await settleOn(1)
    assert.equal((await where()).step, 1)
    assert.ok((await call("next")).ok)
    await settleOn(3)
    const n = await where()
    assert.equal(n.step, 3, `Next from step 1: ${JSON.stringify(n)}`)
    assert.equal(n.at, "np-grant", JSON.stringify(n))
    assert.ok((await call("prev")).ok)
    await settleOn(1)
    const p = await where()
    assert.equal(p.step, 1, `Prev from step 3: ${JSON.stringify(p)}`)
    assert.equal(p.at, "np-home", JSON.stringify(p))
    await call("stop")
  })

  test("play(np-ends-screenless, last) lands on a playable step or shows a stated message; never a null screen", async () => {
    await page.evaluate(() => document.querySelectorAll(".harness-toast").forEach((t: any) => t.remove()))
    const r = await call("play", ENDS, 1)
    await page.waitForTimeout(500)
    const w = await where()
    const landed = w.step != null && w.stepScreen != null && w.outOfScope === false
    const outcome = landed
      ? `landed on playable step ${w.step} (${w.at})`
      : w.toasts.length && w.step == null
        ? `a stated message: ${JSON.stringify(w.toasts)}`
        : "neither"
    console.log(`h8 play(${ENDS}, last) outcome: ${outcome} · ${JSON.stringify({ call: r, ...w })}`)
    assert.ok(r.ok, `play threw: ${r.threw}`)
    assert.ok(
      !(w.step != null && w.stepScreen == null),
      `play rendered step ${w.step} with a null screen (outOfScope ${w.outOfScope}, drawn ${w.at}, toasts ${JSON.stringify(w.toasts)})`
    )
    assert.notEqual(outcome, "neither", JSON.stringify(w))
    await call("stop")
  })

  test("no page error and no console.error through the whole run", () => {
    assert.deepEqual(errors, [])
  })
})
