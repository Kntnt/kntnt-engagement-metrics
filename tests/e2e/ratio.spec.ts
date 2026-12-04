import { expect, type Page, test } from '@playwright/test'
import { inspect, open, record, reports, seconds, viewport } from './helpers.js'

// The reading ratio counts the rendered text on both sides, as rendered now
// (ADR-0016). more.html fits in the window, also with the rest of its story
// shown, so its zone is the whole window and all its rendered text is read
// within a minute.

/** more.html's own script, as a site's would be. */
interface Fixture {
  more(open: boolean): void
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

/** Waits until the size observer has measured the text at `total` rendered letters. */
const rendered = (page: Page, total: number) =>
  expect.poll(async () => (await inspect(page)).letters.total).toBe(total)

/** Stops the page's clock, so that nothing is read while the test looks. */
const pause = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now()))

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
  // The shown text takes longer to read than the reporting threshold, so
  // the milestones are reached as it is read, not all at once.
  expect(seconds(shown)).toBeGreaterThan(10)

  await page.clock.runFor(minutes(1))
  const read = await inspect(page)
  expect(read.stoppedBy).toBe('zone-empty')
  expect(read.letters).toEqual({ total: shown, credited: shown })
  expect(read.metrics.readingRatio).toBe(1)
  expect(await ratioReports(page)).toEqual(ratioMilestones.map((value) => `readingRatio ${value}`))
})

test('text that opens lowers the reading ratio, and read it brings it back to 1', async ({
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
  const read = await inspect(page)
  expect(read.stoppedBy).toBe('zone-empty')
  expect(read.metrics.readingRatio).toBe(1)
  // Each milestone once, although the ratio fell below all but the first
  // and rose past them again.
  expect(await ratioReports(page)).toEqual(ratioMilestones.map((value) => `readingRatio ${value}`))
})

test('read text closed keeps the ratio at 1, and opened again credits nothing more', async ({
  page,
}) => {
  await open(page, 'more')
  const shown = await letters(page, '#title, #lead, #deck')
  const rest = await letters(page, '#rest')
  await more(page, true)
  await rendered(page, shown + rest)
  await page.clock.runFor(minutes(2))
  const read = await inspect(page)
  expect(read.letters).toEqual({ total: shown + rest, credited: shown + rest })

  // Closed, the rest leaves both sides of the ratio, and its credit waits.
  await more(page, false)
  await rendered(page, shown)
  const closed = await inspect(page)
  expect(closed.letters).toEqual({ total: shown, credited: shown })
  expect(closed.metrics.readingRatio).toBe(1)

  // Opened again, it is still read, and the clock does not start for it.
  await more(page, true)
  await rendered(page, shown + rest)
  await page.clock.runFor(minutes(1))
  const reopened = await inspect(page)
  expect(reopened.stoppedBy).toBe('zone-empty')
  expect(reopened.letters).toEqual(read.letters)
  expect(reopened.metrics.readingRatio).toBe(1)
  expect(reopened.metrics.readingTime).toBeCloseTo(read.metrics.readingTime, 6)
})
