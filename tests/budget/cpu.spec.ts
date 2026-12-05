import { type Browser, type CDPSession, expect, test } from '@playwright/test'

/**
 * The CPU budget (ADR-0015, docs/testing-strategy.md): on a long article
 * where nobody does anything, the library may use at most 10 ms more
 * main-thread CPU than the same page without it, over the first 30 s after
 * load. CPU is the sum of TaskDuration from CDP's Performance.getMetrics,
 * as in #1.
 *
 * Until the core has been made faster and smaller (#41), the budget is a
 * goal: when it fails, finish the change and report the figures on #41. Do
 * not optimise on the side, and do not raise the limit.
 */
const limit = 10
const idle = 30_000

/** Seconds of main-thread task time since Performance.enable. */
async function taskDuration(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? Number.NaN
}

/** Milliseconds of main-thread CPU on article.html over 30 idle seconds after load. */
async function idleCpu(browser: Browser, baseURL: string, library: boolean): Promise<number> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 768 } })
  const page = await context.newPage()
  // Without the library, the core's script-tag file is served empty, so the
  // two pages differ in nothing else.
  if (!library) {
    await page.route('**/kntnt-engagement-metrics.min.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    )
  }
  await page.goto('/article.html')
  const running = await page.evaluate(
    () =>
      (window as { KntntEngagementMetrics?: { measurer: { isRunning: boolean } } })
        .KntntEngagementMetrics?.measurer.isRunning ?? false,
  )
  expect(running, 'whether the library runs').toBe(library)

  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  const start = await taskDuration(cdp)
  await page.waitForTimeout(idle)
  const end = await taskDuration(cdp)
  await context.close()
  return (end - start) * 1000
}

test('idle CPU over 30 s stays within 10 ms of the page without the library', async ({
  browser,
  baseURL,
}) => {
  const base = baseURL ?? ''
  const without = await idleCpu(browser, base, false)
  const withLibrary = await idleCpu(browser, base, true)
  const difference = withLibrary - without
  const figures =
    `CPU over 30 s idle: ${withLibrary.toFixed(2)} ms with the library, ` +
    `${without.toFixed(2)} ms without, difference ${difference.toFixed(2)} ms (limit ${limit}).`
  console.log(figures)
  test.info().annotations.push({ type: 'budget', description: figures })
  expect(difference, figures).toBeLessThanOrEqual(limit)
})
