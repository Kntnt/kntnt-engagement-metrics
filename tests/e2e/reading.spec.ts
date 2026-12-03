import { expect, test } from '@playwright/test'
import {
  inspect,
  lettersIn,
  metrics,
  open,
  readingZone,
  scrollTo,
  seconds,
  setVisibility,
  viewport,
} from './helpers.js'

const minutes = (n: number) => n * 60_000

test('abandoned tab: reading time is at most what one zone holds', async ({ page }) => {
  await open(page, 'article')
  const { height } = await viewport(page)
  // At the top of the page the zone reaches the window's top edge.
  const zone: [number, number] = [0, (height * (1 + readingZone)) / 2]
  const cap = seconds(await lettersIn(page, zone))

  await page.clock.runFor(minutes(10))

  const { readingTime } = await metrics(page)
  expect(readingTime).toBeLessThanOrEqual(cap + 1e-6)
  // The zone's text is all credited, so the clock ran for the whole cap.
  expect(readingTime).toBeGreaterThan(cap * 0.99)
  expect((await inspect(page)).stoppedBy).toBe('zone-empty')
})

test('reader: a third of a window at a time, with pauses, reads at least 85 %', async ({
  page,
}) => {
  await open(page, 'article')
  const { height, maxScroll } = await viewport(page)
  const all = seconds(await lettersIn(page))

  for (let y = 0; y < maxScroll; y += height / 3) {
    await scrollTo(page, y)
    await page.clock.runFor(minutes(1))
  }
  await scrollTo(page, maxScroll)
  await page.clock.runFor(minutes(1))

  const { readingRatio, readingTime, scrollDepth } = await metrics(page)
  expect(readingRatio).toBeGreaterThanOrEqual(0.85)
  expect(readingTime).toBeGreaterThanOrEqual(all * 0.85)
  expect(readingTime).toBeLessThanOrEqual(all + 1e-6)
  expect(scrollDepth).toBe(1)
})

test('page that cannot scroll: the zone is the whole window and scroll depth is 1 at once', async ({
  page,
}) => {
  await open(page, 'short')
  const { height, maxScroll } = await viewport(page)
  expect(maxScroll).toBe(0)

  expect((await inspect(page)).zone).toEqual({ top: 0, bottom: height })
  expect((await metrics(page)).scrollDepth).toBe(1)

  await page.clock.runFor(minutes(10))
  expect((await metrics(page)).readingRatio).toBeCloseTo(1, 9)
})

test('hidden at load: nothing is credited until the page becomes visible', async ({ page }) => {
  await open(page, 'article', { visibility: 'hidden' })

  await page.clock.runFor(minutes(5))
  const hidden = await inspect(page)
  expect(hidden.metrics.readingTime).toBe(0)
  expect(hidden.letters.credited).toBe(0)
  expect(hidden.stoppedBy).toBe('hidden')

  await setVisibility(page, 'visible')
  await page.clock.runFor(5_000)
  const shown = await inspect(page)
  expect(shown.stoppedBy).toBeNull()
  // Five seconds of fake time, plus the real moments between the steps.
  expect(shown.metrics.readingTime).toBeGreaterThanOrEqual(5)
  expect(shown.metrics.readingTime).toBeLessThan(5.5)
})

test('tall element: credit grows line by line while scrolling through it', async ({ page }) => {
  await open(page, 'tall')
  const { height } = await viewport(page)
  const { top, size } = await page.evaluate(() => {
    const rect = document.getElementById('tall')?.getBoundingClientRect()
    return { top: (rect?.top ?? 0) + window.scrollY, size: rect?.height ?? 0 }
  })
  expect(size).toBeGreaterThan(2 * height)
  const zoneBottom = (height * (1 + readingZone)) / 2
  const credited = async () =>
    (await inspect(page)).text.find((text) => text.id === 'tall')?.credited

  // About a line and a half per step. Each pause is long enough to read
  // what has entered the zone (the first zone holds about a minute of
  // text), so the credit reaches the zone's bottom.
  for (let y = 0; y <= 200; y += 40) {
    await scrollTo(page, y)
    await page.clock.runFor(minutes(2))
    const end = (y + zoneBottom - top) / size
    const intervals = await credited()
    expect(intervals).toHaveLength(1)
    expect(intervals?.[0]?.[0]).toBe(0)
    expect(intervals?.[0]?.[1]).toBeCloseTo(end, 4)
  }
})
