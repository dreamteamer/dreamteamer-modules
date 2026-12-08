// HELD-OUT (cr-rnd-005-h7-all-screenless): a journey whose every step is screenless (system: true, a command, a
// caption, no screen) is exported with nothing to play: kept, every step out of scope and screenless with its command,
// coverage 0 built / 0 stub, playable() empty. In the player, pressing Play neither throws nor routes to a null screen —
// it shows a stated message or stays on the guide (either is accepted; the test prints which it saw). dt-prototype
// play reports no route-missing or journey-crashed failure for it. Needs Chromium: it FAILS rather than skips when
// none resolves. Written by the test writer, not the builder.
import { test, describe, before, after } from "node:test"
import assert from "node:assert"
import { chromium, browserNoise } from "../../lib/prototype/node/devdep.ts"
import { serve } from "../../lib/prototype/node/serve.ts"
import { loadConfig } from "../../lib/prototype/node/config.ts"
import { playable } from "../../lib/prototype/node/play.ts"
import { coverageOf } from "../../lib/prototype/browser/player.js"
import { buildProto, screenlessStep, personStep, BY_KEY, APP } from "./lib/cr-rnd-005-proto.ts"
import { play as playBin } from "./lib/hp-fixture.ts"
import { cleanup } from "./lib/common.ts"

declare const document: any, window: any, location: any

after(cleanup)

const KEY = "np-all-screenless"
const COMMANDS = ["commands/grants/intake", "commands/grants/route", "commands/grants/notify"]
const JOURNEYS = {
  [KEY]: COMMANDS.map((c, i) => screenlessStep(c, `system step ${i + 1}`)),
  "np-visit": [personStep("np-home", "see-home")],
}

describe("held-out h7: a journey whose every step is screenless", () => {
  let proto: Awaited<ReturnType<typeof buildProto>>
  before(async () => {
    await chromium() // throws, failing the suite, when no Chromium resolves
    proto = await buildProto(JOURNEYS)
  })

  test("the export keeps it, every step outOfScope and screenless with its command, no error or warning for it", () => {
    const { result } = proto
    assert.deepEqual(result.errors, [])
    const j = result.journeys.journeys.find((x: any) => x.key === KEY)
    assert.ok(j, "the journey is not kept")
    assert.equal(j.steps.length, 3)
    j.steps.forEach((s: any, i: number) => {
      assert.strictEqual(s.outOfScope, true, `step ${i + 1}: ${JSON.stringify(s)}`)
      assert.strictEqual(s.screenless, true, `step ${i + 1}: ${JSON.stringify(s)}`)
      assert.equal(s.command, COMMANDS[i], `step ${i + 1}: ${JSON.stringify(s)}`)
      assert.strictEqual(s.screen, null, `step ${i + 1}: ${JSON.stringify(s)}`)
    })
    const forIt = (m: string) => m.includes(`rnd/user-journeys/${KEY}`)
    assert.deepEqual(result.warnings.filter(forIt), [], "a warning names the journey")
  })

  test("coverageOf gives built 0 and stub 0; playable() is empty", () => {
    const j = proto.result.journeys.journeys.find((x: any) => x.key === KEY)
    assert.deepEqual(coverageOf(j, BY_KEY), { built: 0, stub: 0 })
    assert.deepEqual(playable(j, proto.playback[KEY]), [])
  })

  test("pressing Play in the guide neither throws nor routes to a null screen: a stated message or the guide", async () => {
    const c = await loadConfig(proto.dir)
    const pw = await chromium(proto.dir)
    const srv = await serve(c)
    const browser = await pw.launch()
    try {
      const page = await browser.newPage()
      const errors: string[] = []
      page.on("pageerror", (e: Error) => errors.push(`pageerror: ${e.message}`))
      page.on("console", (m: any) => {
        if (m.type() === "error" && !browserNoise(m)) errors.push(`console.error: ${m.text()}`)
      })
      await page.goto(`${srv.base}#/`)
      await page.waitForFunction((app: string) => !!window[app]?.demo, APP, { timeout: 15000 })
      await page.evaluate(({ app, key }: { app: string; key: string }) => window[app].demo.openGuide("journey", key), {
        app: APP,
        key: KEY,
      })
      await page.waitForSelector('dialog.demo-guide [data-demo="guide-play"]', { timeout: 4000 })
      await page.evaluate(() => document.querySelectorAll(".harness-toast").forEach((t: any) => t.remove()))
      const hashBefore = await page.evaluate(() => location.hash)
      await page.click('dialog.demo-guide [data-demo="guide-play"]')
      await page.waitForTimeout(600)
      const seen = await page.evaluate(
        ({ app, key }: { app: string; key: string }) => {
          const st = window[app].demo.state()
          const j = window.__c5data.journeys.find((x: any) => x.key === key)
          const rec = st ? j.steps[st.step - 1] : null
          return {
            state: st,
            stepScreen: rec ? rec.screen : undefined,
            guideOpen: !!document.querySelector("dialog.demo-guide[open]"),
            toasts: [...document.querySelectorAll(".harness-toast")].map((t: any) => t.textContent),
            bar: document.querySelector(".demo-bar:not([hidden])")?.textContent ?? null,
            hash: location.hash,
            at: window[app].current()?.screen?.key ?? null,
          }
        },
        { app: APP, key: KEY }
      )
      const outcome =
        seen.state == null && seen.guideOpen
          ? "stays on the guide"
          : seen.toasts.length && (seen.state == null || seen.stepScreen != null)
            ? `a stated message: ${JSON.stringify(seen.toasts)}`
            : "neither"
      console.log(`h7 Play outcome: ${outcome} · ${JSON.stringify({ ...seen, hashBefore })}`)
      assert.deepEqual(errors, [], "Play threw")
      assert.ok(
        !(seen.state && seen.stepScreen == null),
        `Play routed to a step with a null screen: step ${seen.state?.step}/${seen.state?.of}, outOfScope ${seen.state?.outOfScope}, bar ${JSON.stringify(seen.bar)}, toasts ${JSON.stringify(seen.toasts)}, guide open ${seen.guideOpen}`
      )
      assert.notEqual(
        outcome,
        "neither",
        `Play neither showed a stated message nor stayed on the guide: ${JSON.stringify(seen)}`
      )
    } finally {
      await browser.close()
      srv.stop()
    }
  })

  test("dt-prototype play reports no route-missing or journey-crashed failure for it", () => {
    const r = playBin(proto.dir)
    console.log(`h7 dt-prototype play exit ${r.code}\n${r.out}`)
    assert.ok(r.coverage, `no coverage.json:\n${r.out}`)
    const bad = r.coverage.failures.filter(
      (f: any) => f.journey === KEY && (f.kind === "route missing" || f.kind === "journey crashed")
    )
    assert.deepEqual(bad, [], r.out)
    assert.ok(
      !/\[(route missing|journey crashed)\]/.test(
        r.out
          .split("\n")
          .filter(l => l.includes(KEY))
          .join("\n")
      ),
      r.out
    )
  })
})
