import { expect, test } from '@playwright/test'
import { inspect, metrics, open, scrollTo, viewport } from './helpers.js'

test('fast scroller: to the bottom in 2 s earns almost no reading time', async ({ page }) => {
  await open(page, 'article')
  const { maxScroll } = await viewport(page)
  expect(maxScroll).toBeGreaterThan(1000)

  // Twenty steps, 100 ms apart, as a flick of the wheel or a swipe makes.
  for (let step = 1; step <= 20; step++) {
    await page.clock.runFor(100)
    await scrollTo(page, (maxScroll * step) / 20)
  }

  const scrolled = await inspect(page)
  expect(scrolled.stoppedBy).toBe('fast-scroll')
  // The clock ran only until the first speed sample, 200 ms into the
  // scroll, and so stayed far below the reporting threshold and the first
  // reading time milestone.
  expect(scrolled.metrics.readingTime).toBeLessThan(2)
  expect(scrolled.metrics.readingTime).toBeLessThan(0.5)
  expect(scrolled.metrics.scrollDepth).toBe(1)

  // scrollRelease after the last fast sample, the clock runs again.
  await page.clock.runFor(1000)
  expect((await inspect(page)).stoppedBy).toBeNull()
})

test('slow scroller: at 20 px/s the clock keeps running', async ({ page }) => {
  await open(page, 'article')
  // The page's own clock, fake but flowing, which the library reads too.
  const now = () => page.evaluate(() => performance.now() / 1000)
  const start = { readingTime: (await metrics(page)).readingTime, at: await now() }

  // 2 px every 100 ms for 20 s.
  for (let step = 1; step <= 200; step++) {
    await page.clock.runFor(100)
    await scrollTo(page, 2 * step)
    if (step % 20 === 0) expect((await inspect(page)).stoppedBy).toBeNull()
  }

  const { readingTime } = await metrics(page)
  const elapsed = (await now()) - start.at
  // Twenty seconds of fake time, plus the real moments between the steps,
  // and the clock ran for all of it.
  expect(elapsed).toBeGreaterThanOrEqual(20)
  expect(readingTime - start.readingTime).toBeGreaterThan(elapsed - 0.1)
})
