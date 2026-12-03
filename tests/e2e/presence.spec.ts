import { expect, test } from '@playwright/test'
import { inspect, open, scrollTo } from './helpers.js'

test('window loses focus without activity: the clock stops until a scroll', async ({ page }) => {
  await open(page, 'article')
  await page.clock.runFor(5_000)

  // Headless Chromium keeps every page focused, so the blur is dispatched.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  const left = await inspect(page)
  expect(left.stoppedBy).toBe('absent')

  // No idle timeout and no activity: the clock stays stopped.
  await page.clock.runFor(60_000)
  const away = await inspect(page)
  expect(away.stoppedBy).toBe('absent')
  expect(away.metrics.readingTime).toBe(left.metrics.readingTime)

  // A scroll in the window without focus brings the visitor back.
  await scrollTo(page, 100)
  await page.clock.runFor(5_000)
  const back = await inspect(page)
  expect(back.stoppedBy).toBeNull()
  // Five seconds of fake time, plus the real moments between the steps.
  expect(back.metrics.readingTime - away.metrics.readingTime).toBeGreaterThanOrEqual(5)
  expect(back.metrics.readingTime - away.metrics.readingTime).toBeLessThan(5.5)
})

test('window loses focus: moving the pointer over it brings the visitor back', async ({ page }) => {
  await open(page, 'article')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.clock.runFor(10_000)
  expect((await inspect(page)).metrics.readingTime).toBeLessThan(0.5)

  await page.mouse.move(200, 200)
  await page.clock.runFor(5_000)
  const back = await inspect(page)
  expect(back.stoppedBy).toBeNull()
  expect(back.metrics.readingTime).toBeGreaterThanOrEqual(5)
})
