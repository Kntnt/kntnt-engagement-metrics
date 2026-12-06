import { expect, test } from '@playwright/test'
import { countHitTests, hitTests, inspect, metrics, open, scrollTo, viewport } from './helpers.js'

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

test('fast scroller: covered text is checked once the fast scroll is released, not at each scroll end', async ({
  page,
}) => {
  await open(page, 'article')
  const { maxScroll } = await viewport(page)
  await page.evaluate(() => {
    const counted = window as unknown as { scrollEnds: number }
    counted.scrollEnds = 0
    window.addEventListener('scrollend', () => counted.scrollEnds++)
  })
  const scrollEnds = () =>
    page.evaluate(() => (window as unknown as { scrollEnds: number }).scrollEnds)
  const step = async (n: number) => {
    await page.clock.runFor(100)
    await scrollTo(page, (maxScroll * n) / 20)
  }

  // The first steps, until the first speed sample finds the scroll fast.
  await step(1)
  await step(2)
  await step(3)
  expect((await inspect(page)).stoppedBy).toBe('fast-scroll')

  // Every step is a scroll of its own, which the browser ends, and none of
  // them checks while the fast scroll stops the clock.
  await countHitTests(page)
  const ends = await scrollEnds()
  for (let n = 4; n <= 20; n++) await step(n)
  await expect.poll(scrollEnds).toBeGreaterThan(ends + 10)
  expect(await hitTests(page)).toBe(0)

  // The release checks.
  await page.clock.runFor(600)
  expect((await inspect(page)).stoppedBy).toBeNull()
  expect(await hitTests(page)).toBeGreaterThan(0)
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
