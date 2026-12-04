import { expect, type Page, test } from '@playwright/test'
import type { Config } from '../../packages/core/src/types.js'
import {
  box,
  creditedIn,
  inspect,
  lettersIn,
  open,
  scrollTo,
  seconds,
  viewport,
} from './helpers.js'

const minutes = (n: number) => n * 60_000

// The check samples one point in every 20 px of text, so the edge of a
// covered strip can lie up to 10 px from the edge of what covers it.
const sampling = 10

/** A window band moved up by `y`, as the text in it moves when the page scrolls down by `y`. */
const up = ([top, bottom]: [number, number], y: number): [number, number] => [top - y, bottom - y]

/** Scrolls to `y` and waits for the scroll to end, which checks for covered text. */
async function scrollAndEnd(page: Page, y: number): Promise<void> {
  await page.evaluate(
    (target) =>
      new Promise<void>((resolve) => {
        window.addEventListener('scrollend', () => resolve(), { once: true })
        window.scrollTo(0, target)
      }),
    y,
  )
}

/** Opens or closes an overlay in overlays.html, as the site's own script would. */
async function overlay(page: Page, id: string, open: boolean): Promise<void> {
  await page.evaluate(
    ([name, shown]) =>
      (window as unknown as { overlay(id: string, open: boolean): void }).overlay(name, shown),
    [id, open] as const,
  )
}

/**
 * The part of the zone under an overlay, and the part above it, as window
 * bands, with the overlay's box. The bands keep clear of the overlay's edges
 * by the sampling's margin.
 */
async function bands(page: Page, id: string) {
  const { zone } = await inspect(page)
  const [top, bottom] = await box(page, `#${id}`)
  const under: [number, number] = [
    Math.max(top, zone.top) + sampling,
    Math.min(bottom, zone.bottom) - sampling,
  ]
  const above: [number, number] = [zone.top, top - sampling]
  expect(await lettersIn(page, under)).toBeGreaterThan(0)
  return { top, bottom, under, above }
}

/** Every covered strip lies on what covers the text, within the sampling's margin. */
function expectStripsWithin(
  covered: ReadonlyArray<readonly [number, number]>,
  top: number,
  bottom: number,
) {
  expect(covered.length).toBeGreaterThan(0)
  for (const [start, end] of covered) {
    expect(start).toBeGreaterThanOrEqual(top - sampling)
    expect(end).toBeLessThanOrEqual(bottom + sampling)
  }
}

/** Every letter in the band has been credited. */
async function expectAllCredited(page: Page, band: [number, number]) {
  expect(await creditedIn(page, band)).toBeGreaterThan((await lettersIn(page, band)) * 0.999)
}

test('fixed header: the text under it is never credited', async ({ page }) => {
  // The zone is the whole window, so that it reaches under the header. With
  // the default zone the header lies above the zone once the page scrolls.
  await open(page, 'article', { config: { readingZone: [0, 1] } })
  const { height } = await viewport(page)
  await scrollTo(page, 500)
  const [, headerBottom] = await box(page, '.site-header')
  const under: [number, number] = [0, headerBottom - sampling]
  expect(await lettersIn(page, under)).toBeGreaterThan(0)

  await page.clock.runFor(minutes(10))

  const inspection = await inspect(page)
  expect(inspection.stoppedBy).toBe('zone-empty')
  expectStripsWithin(inspection.covered, 0, headerBottom)
  expect(await creditedIn(page, under)).toBe(0)
  // Everything below the header was read.
  await expectAllCredited(page, [headerBottom + sampling, height])
})

/**
 * A banner at the bottom of the window, open from the start and left open
 * until the visitor has read everything else in the zone. Credit goes top
 * down, so only then would the text under the banner be next.
 */
async function bannerLeftOpen(page: Page, id: string, config?: Partial<Config>) {
  await open(page, 'overlays', { config, query: { open: id } })
  const { top, bottom, under, above } = await bands(page, id)

  await page.clock.runFor(minutes(10))
  const left = await inspect(page)
  expect(left.stoppedBy).toBe('zone-empty')
  expectStripsWithin(left.covered, top, bottom)
  expect(await creditedIn(page, under)).toBe(0)
  await expectAllCredited(page, above)

  // The visitor closes the banner, reads on and scrolls down a line. The
  // end of the scroll checks the page again at once and finds the text
  // uncovered.
  await page.click(`#${id} [data-close]`)
  const line = 30
  await scrollAndEnd(page, line)
  await page.clock.runFor(minutes(10))
  expect((await inspect(page)).covered).toEqual([])
  await expectAllCredited(page, up(under, line))
}

test('cookie banner left open: the text under it earns nothing until it closes', async ({
  page,
}) => {
  await bannerLeftOpen(page, 'cookie-banner')
})

test('bottom banner left open: the text under it earns nothing until it closes', async ({
  page,
}) => {
  // The zone is the whole window, so that it reaches down to the banner,
  // as the default zone does only at the end of the page.
  await bannerLeftOpen(page, 'bottom-banner', { readingZone: [0, 1] })
})

test('pop-up opened while reading: its text earns nothing from the next check until it closes', async ({
  page,
}) => {
  // At 300 letters per minute the 240 or so letters of the zone beside the
  // pop-up last 48 s, so the clock still runs, and checks every
  // coverageInterval, when the pop-up closes after 25 s.
  await open(page, 'overlays', { config: { readingSpeed: 300 } })
  await page.clock.runFor(1_000)
  await overlay(page, 'popup', true)
  const { top, bottom, under } = await bands(page, 'popup')

  // The first check after the pop-up opened has run by now, and found it.
  // The text under it may have been credited a little before then.
  await page.clock.runFor(3_000)
  expectStripsWithin((await inspect(page)).covered, top, bottom)
  const before = await creditedIn(page, under)

  // Credit goes top down, from just above the pop-up, so without the check
  // it would reach the text under it in this time.
  await page.clock.runFor(20_000)
  expect((await inspect(page)).stoppedBy).toBeNull()
  expect(await creditedIn(page, under)).toBe(before)

  // Closed, the next check finds its text uncovered.
  await page.click('#popup [data-close]')
  await page.clock.runFor(minutes(10))
  expect((await inspect(page)).covered).toEqual([])
  await expectAllCredited(page, under)
})

test('consent dialog over the whole window: the text earns reading time once it closes, without a scroll', async ({
  page,
}) => {
  await open(page, 'overlays', { query: { open: 'consent' } })
  const { zone } = await inspect(page)
  const band: [number, number] = [zone.top, zone.bottom]
  const letters = await lettersIn(page, band)
  expect(letters).toBeGreaterThan(0)

  // The dialog's backdrop covers all the text in the zone, so the clock is
  // stopped from the start.
  await page.clock.runFor(minutes(1))
  const covering = await inspect(page)
  expect(covering.stoppedBy).toBe('zone-empty')
  expect(covering.metrics.readingTime).toBe(0)
  expect(await creditedIn(page, band)).toBe(0)

  // The visitor accepts and reads on, without a scroll. Nothing on the page
  // tells the core that the dialog closed, so the next periodic check is
  // what finds the text uncovered.
  await page.click('#consent [data-close]')
  await page.clock.runFor(minutes(10))
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  const closed = await inspect(page)
  expect(closed.covered).toEqual([])
  await expectAllCredited(page, band)
  expect(closed.metrics.readingTime).toBeCloseTo(seconds(letters), 0)
})
