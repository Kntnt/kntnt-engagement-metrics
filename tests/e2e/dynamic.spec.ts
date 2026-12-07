import { expect, type Page, test } from '@playwright/test'
import {
  box,
  countMeasurements,
  inspect,
  measurements,
  metrics,
  open,
  record,
  reports,
  scrollTo,
  setVisibility,
  viewport,
} from './helpers.js'

/**
 * dynamic.html's own script, as a site's would be: it adds text after load,
 * opens its accordion, and changes the view as a single-page app does,
 * calling the measurer's reset().
 */
interface Fixture {
  addText(count: number): void
  changeView(): void
  KntntEngagementMetrics: { measurer: { rescan(): void; reset(): void } }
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

/**
 * Runs in the page before its scripts, and makes Chromium a browser without
 * `scrollend`, as Safari before 26.2, where the core's timer ends a scroll
 * 150 ms after its last scroll event.
 */
function withoutScrollend() {
  for (const target of [window, Window.prototype, Document.prototype, Element.prototype]) {
    delete (target as { onscrollend?: unknown }).onscrollend
  }
  window.addEventListener('scrollend', (event) => event.stopImmediatePropagation(), true)
}

test('text added with data-observe is not found while the page is hidden, also when a scroll ends then', async ({
  page,
}) => {
  await page.addInitScript(withoutScrollend)
  await open(page, 'dynamic', { config: { observe: true }, visibility: 'visible' })
  expect(await page.evaluate(() => 'onscrollend' in window)).toBe(false)

  // Text is added, and the rescan is due 500 ms after. Just before then,
  // the visitor scrolls and leaves the tab, and the timer that ends the
  // scroll 150 ms later fires after the rescan is due.
  await addText(page, 1)
  await page.clock.runFor(400)
  await scrollTo(page, 100)
  await setVisibility(page, 'hidden')
  await countMeasurements(page)
  await page.clock.runFor(200)

  // The core does no work while the page is hidden: the rescan waits.
  expect(await measurements(page)).toBe(0)
  expect(Object.keys(await text(page))).not.toContain('added-1')

  // Shown again, the page is measured, and the rescan runs.
  await setVisibility(page, 'visible')
  await page.clock.runFor(10)
  expect(Object.keys(await text(page))).toContain('added-1')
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

/**
 * Scroll depth from the page's own layout, independently of the library:
 * the rendered letters above the lowest point seen ÷ all rendered letters.
 * The page has not been scrolled, so the lowest point seen is the window's
 * bottom.
 */
const renderedDepth = (page: Page) =>
  page.evaluate(() => {
    const selector = 'article :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)'
    let above = 0
    let all = 0
    for (const node of document.querySelectorAll(selector)) {
      if (!node.checkVisibility()) continue
      const letters = node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0
      const rect = node.getBoundingClientRect()
      all += letters
      above += letters * Math.max(0, Math.min(1, (window.innerHeight - rect.top) / rect.height))
    }
    return above / all
  })

test('text that is not rendered counts on neither side of scroll depth', async ({ page }) => {
  await open(page, 'dynamic')
  await record(page)
  // Most of the text is in "Read more", the accordion and the <details>,
  // none of which is rendered. Counted as seen, it would put scroll depth
  // near 1 before the visitor has scrolled at all.
  const depth = await renderedDepth(page)
  expect(depth).toBeLessThan(0.7)
  expect((await metrics(page)).scrollDepth).toBeCloseTo(depth, 2)

  // At the threshold, only the scroll depth milestones that the rendered
  // text has reached are sent.
  await page.clock.runFor(12_000)
  const scrolled = (await reports(page)).filter((report) => report.startsWith('scrollDepth'))
  expect(scrolled).toEqual(['scrollDepth 25', 'scrollDepth 50'])

  // Opened, "Read more" is rendered below the window, and scroll depth
  // falls to count it. What was sent stays sent.
  await page.evaluate(() => document.getElementById('more-toggle')?.click())
  await expect.poll(async () => (await metrics(page)).scrollDepth).toBeLessThan(depth - 0.1)
  expect((await metrics(page)).scrollDepth).toBeCloseTo(await renderedDepth(page), 2)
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

test('reset() while fonts load: only the page view running measures when they have loaded', async ({
  page,
}) => {
  // The article's font is held back, so that the page's fonts are loading
  // while a single-page app changes its view several times. When they have
  // loaded, the text may have moved, and the page view running measures it
  // again. The views that have ended measure nothing.
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/held.woff2', async (route) => {
    await held
    // Not found, so that the text keeps the fallback font and no size
    // changes: only the end of the loading measures.
    await route.fulfill({ status: 404, body: '' })
  })
  await open(page, 'dynamic')
  await page.evaluate(() => {
    const style = document.createElement('style')
    style.textContent =
      '@font-face { font-family: Held; src: url(/held.woff2) } article { font-family: Held, serif }'
    document.head.append(style)
    void document.fonts.load('1em Held')
  })
  expect(await page.evaluate(() => document.fonts.status)).toBe('loading')
  await page.evaluate(() => {
    const { measurer } = (window as unknown as Fixture).KntntEngagementMetrics
    for (const _ of [1, 2, 3, 4, 5]) measurer.reset()
  })
  // The size observer of the page view running measures once the page has
  // rendered, before the count starts.
  await page.waitForTimeout(250)
  await countMeasurements(page)

  release()
  await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded')
  await page.waitForTimeout(250)
  expect(await measurements(page)).toBe(1)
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
