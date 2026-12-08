import { expect, type Page, test } from '@playwright/test'
import { inspect, open, record, reports, seconds, viewport } from './helpers.js'

// The reading ratio counts the rendered text on both sides, as rendered now
// (ADR-0016). more.html fits in the window, also with the rest of its story
// shown, so its zone is the whole window and all its rendered text is
// credited within a minute.

/** more.html's own script, as a site's would be. */
interface Fixture {
  more(open: boolean): void
  unfold(open: boolean): void
}

/** The default reading ratio milestones, from docs/api-contracts.md. */
const ratioMilestones = [25, 50, 75, 90]

const minutes = (n: number) => n * 60_000

/** Letters as the library counts them in plain English text, of the elements `selector` matches. */
const letters = (page: Page, selector: string) =>
  page.$$eval(selector, (nodes) =>
    nodes.reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/** Shows or hides the rest of the story, as the page's own script does. */
const more = (page: Page, open: boolean) =>
  page.evaluate((open) => (window as unknown as Fixture).more(open), open)

/** Gives the folded paragraph its height, or takes it away, as the page's own script does. */
const unfold = (page: Page, open: boolean) =>
  page.evaluate((open) => (window as unknown as Fixture).unfold(open), open)

/** Waits until the size observer has measured the text at `total` rendered letters. */
const rendered = (page: Page, total: number) =>
  expect.poll(async () => (await inspect(page)).letters.total).toBe(total)

/**
 * Stops the page's clock, so that nothing is credited while the test looks.
 * It stops a second ahead, because the page's time runs on while the test
 * reads it, and the clock cannot be paused in the past. Each test pauses
 * only once nothing is left to credit, so that second credits nothing.
 */
const pause = async (page: Page) =>
  page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)

/** The reading ratio milestones reported so far. */
const ratioReports = async (page: Page) =>
  (await reports(page)).filter((report) => report.startsWith('readingRatio'))

test('text not shown is out of the reading ratio, which reaches 1 with every milestone', async ({
  page,
}) => {
  await open(page, 'more')
  await record(page)
  expect((await viewport(page)).maxScroll).toBe(0)
  const shown = await letters(page, '#title, #lead, #deck')
  // The shown text takes longer to credit than the reporting threshold, so
  // the milestones are reached as it is credited, not all at once.
  expect(seconds(shown)).toBeGreaterThan(10)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.letters).toEqual({ total: shown, credited: shown })
  expect(credited.metrics.readingRatio).toBe(1)
  expect(await ratioReports(page)).toEqual(ratioMilestones.map((value) => `readingRatio ${value}`))
})

test('text that opens lowers the reading ratio, and crediting it brings it back to 1', async ({
  page,
}) => {
  await open(page, 'more')
  await record(page)
  const shown = await letters(page, '#title, #lead, #deck')
  const rest = await letters(page, '#rest')
  await page.clock.runFor(minutes(1))
  expect((await inspect(page)).metrics.readingRatio).toBe(1)

  await pause(page)
  await more(page, true)
  await rendered(page, shown + rest)
  expect((await viewport(page)).maxScroll).toBe(0)
  const opened = await inspect(page)
  expect(opened.letters).toEqual({ total: shown + rest, credited: shown })
  expect(opened.metrics.readingRatio).toBeCloseTo(shown / (shown + rest), 9)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.metrics.readingRatio).toBe(1)
  // Each milestone once, although the ratio fell below all but the first
  // and rose past them again.
  expect(await ratioReports(page)).toEqual(ratioMilestones.map((value) => `readingRatio ${value}`))
})

test('credited text closed keeps the ratio at 1, and opened again credits nothing more', async ({
  page,
}) => {
  await open(page, 'more')
  const shown = await letters(page, '#title, #lead, #deck')
  const rest = await letters(page, '#rest')
  await more(page, true)
  await rendered(page, shown + rest)
  await page.clock.runFor(minutes(2))
  const credited = await inspect(page)
  expect(credited.letters).toEqual({ total: shown + rest, credited: shown + rest })

  // Closed, the rest leaves both sides of the ratio, and its credit waits.
  await more(page, false)
  await rendered(page, shown)
  const closed = await inspect(page)
  expect(closed.letters).toEqual({ total: shown, credited: shown })
  expect(closed.metrics.readingRatio).toBe(1)

  // Opened again, it is still credited, and the clock does not start for it.
  await more(page, true)
  await rendered(page, shown + rest)
  await page.clock.runFor(minutes(1))
  const reopened = await inspect(page)
  expect(reopened.stoppedBy).toBe('zone-empty')
  expect(reopened.letters).toEqual(credited.letters)
  expect(reopened.metrics.readingRatio).toBe(1)
  expect(reopened.metrics.readingTime).toBeCloseTo(credited.metrics.readingTime, 6)
})

test('text with no height is out of the reading ratio until it gets one', async ({ page }) => {
  // A paragraph folded to height 0 is rendered, but the visitor cannot see
  // its text, and it can never be in the zone.
  await open(page, 'more')
  const shown = await letters(page, '#title, #lead, #deck')
  const folded = await letters(page, '#folded')
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.letters).toEqual({ total: shown, credited: shown })
  expect(credited.metrics.readingRatio).toBe(1)

  // With a height, it enters both sides of the ratio and can be credited.
  await pause(page)
  await unfold(page, true)
  await rendered(page, shown + folded)
  expect((await inspect(page)).letters).toEqual({ total: shown + folded, credited: shown })
  await page.clock.runFor(minutes(1))
  const unfolded = await inspect(page)
  expect(unfolded.letters).toEqual({ total: shown + folded, credited: shown + folded })
  expect(unfolded.metrics.readingRatio).toBe(1)

  // Folded again, it leaves both sides, and its credit waits.
  await unfold(page, false)
  await rendered(page, shown)
  expect((await inspect(page)).metrics.readingRatio).toBe(1)
  // Unfolded within 200 ms of the measurement that found it folded, at the
  // same instant of the paused clock, it is measured 200 ms after that one.
  await unfold(page, true)
  await page.clock.runFor(200)
  await rendered(page, shown + folded)
  expect((await inspect(page)).letters).toEqual(unfolded.letters)
})
