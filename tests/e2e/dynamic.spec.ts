import { expect, type Page, test } from '@playwright/test'
import { box, inspect, open, record, reports, scrollTo, viewport } from './helpers.js'

/**
 * dynamic.html's own script, as a site's would be: it adds text after load,
 * opens its accordion, and changes the view as a single-page app does,
 * calling the measurer's reset().
 */
interface Fixture {
  addText(count: number): void
  changeView(): void
  KntntEngagementMetrics: { measurer: { rescan(): void } }
}

const minutes = (n: number) => n * 60_000

/** Each text element by id, with its letters and credited shares. */
const text = async (page: Page) =>
  Object.fromEntries((await inspect(page)).text.map(({ id, ...rest }) => [id, rest]))

const addText = (page: Page, count: number) =>
  page.evaluate((n) => (window as unknown as Fixture).addText(n), count)

test('text added with data-observe is found and can be credited', async ({ page }) => {
  await open(page, 'dynamic', { config: { observe: true } })
  const before = (await inspect(page)).letters.total
  await addText(page, 2)

  // Found once the page has not changed for 500 ms.
  await page.clock.runFor(400)
  expect(Object.keys(await text(page))).not.toContain('added-1')
  await page.clock.runFor(200)
  const found = await text(page)
  expect(Object.keys(found)).toEqual(expect.arrayContaining(['added-1', 'added-2']))
  expect((await inspect(page)).letters.total).toBe(
    before + (found['added-1']?.letters ?? 0) + (found['added-2']?.letters ?? 0),
  )

  // At the bottom of the page, the added text is in the zone and is read.
  await scrollTo(page, (await viewport(page)).maxScroll)
  await page.clock.runFor(minutes(2))
  expect((await text(page))['added-2']?.credited).toEqual([[0, 1]])
})

test('text added without data-observe is not found', async ({ page }) => {
  await open(page, 'dynamic')
  const before = (await inspect(page)).letters.total
  await addText(page, 2)

  await page.clock.runFor(minutes(1))
  expect(Object.keys(await text(page))).not.toContain('added-1')
  expect((await inspect(page)).letters.total).toBe(before)
})

test('accordion opened: its text becomes available', async ({ page }) => {
  await open(page, 'dynamic')
  // Read everything the first zone shows, with the accordion closed.
  await page.clock.runFor(minutes(5))
  const closed = await inspect(page)
  expect(closed.stoppedBy).toBe('zone-empty')
  expect(closed.text.find(({ id }) => id === 'panel-1')?.credited).toEqual([])

  await page.click('#toggle')
  // The size observer notices the panel open, and its text is in the zone.
  await expect.poll(async () => (await inspect(page)).stoppedBy).toBeNull()
  await page.clock.runFor(minutes(1))
  const opened = await text(page)
  expect(opened['panel-1']?.credited).toEqual([[0, 1]])
  expect(opened['panel-2']?.credited).toEqual([[0, 1]])
})

test('closed <details>: its text earns nothing, and the text after it is read', async ({
  page,
}) => {
  await open(page, 'dynamic')
  // The case this guards: Chromium gives the closed text a box on top of
  // the paragraph after it. If a later Chromium stops doing so, the test
  // below proves nothing, and this says why.
  const [hiddenTop, hiddenBottom] = await box(page, '#notes-1')
  const [deckTop] = await box(page, '#deck')
  expect(hiddenBottom - hiddenTop).toBeGreaterThan(0)
  expect(hiddenBottom).toBeGreaterThan(deckTop)

  // Read everything the first zone shows, with the <details> closed.
  await page.clock.runFor(minutes(5))
  const closed = await inspect(page)
  expect(closed.stoppedBy).toBe('zone-empty')
  const text = Object.fromEntries(closed.text.map(({ id, credited }) => [id, credited]))
  expect(text['notes-1']).toEqual([])
  expect(text.deck).toEqual([[0, 1]])
  // Nothing covers the text: the closed text's box is not taken for
  // something on top of the paragraph after it.
  expect(closed.covered).toEqual([])

  await page.click('#notes summary')
  // The size observer notices it open, and its text is in the zone.
  await expect.poll(async () => (await inspect(page)).stoppedBy).toBeNull()
  await page.clock.runFor(minutes(1))
  expect((await inspect(page)).text.find(({ id }) => id === 'notes-1')?.credited).toEqual([[0, 1]])
})

test('reset(): a summary for the old view, and every milestone re-armed', async ({ page }) => {
  await open(page, 'dynamic')
  await record(page)
  await page.clock.runFor(12_000)
  const old = await reports(page)
  expect(old).toContain('readingTime 10')

  await page.evaluate(() => (window as unknown as Fixture).changeView())
  const ended = (await reports(page)).slice(old.length)
  expect(ended).toEqual([expect.stringMatching(/^summary 1[23]$/)])
  expect(Object.keys(await text(page))).toEqual(['next-title', 'next-lead', 'next-detail'])
  expect((await inspect(page)).metrics.readingTime).toBeLessThan(1)

  // The new view reports from the threshold again, as a page view of its own.
  await page.clock.runFor(12_000)
  const view = (await reports(page)).slice(old.length + 1)
  expect(view).toContain('readingTime 10')
  expect(view).toContain('scrollDepth 100')
})

test('rescan(): credited text stays credited, and added text starts uncredited', async ({
  page,
}) => {
  await open(page, 'dynamic')
  // Long enough to read all of the first zone, so that nothing more is
  // credited while the test looks.
  await page.clock.runFor(minutes(5))
  const before = await inspect(page)
  expect(before.stoppedBy).toBe('zone-empty')

  await addText(page, 1)
  await page.evaluate(() => (window as unknown as Fixture).KntntEngagementMetrics.measurer.rescan())
  const after = await inspect(page)
  for (const { id, credited } of before.text) {
    expect(after.text.find((text) => text.id === id)?.credited, id).toEqual(credited)
  }
  expect(after.text.at(-1)).toMatchObject({ id: 'added-1', credited: [] })
  expect(after.letters.credited).toBeCloseTo(before.letters.credited, 6)
  expect(after.letters.total).toBeGreaterThan(before.letters.total)
  expect(after.metrics.readingTime).toBeCloseTo(before.metrics.readingTime, 6)
})
