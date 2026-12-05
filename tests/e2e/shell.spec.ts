import { expect, type Page, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import {
  inspect,
  open,
  type PageInspection,
  record,
  reports,
  scrollTo,
  viewport,
} from './helpers.js'

// A page whose text is all in a box that scrolls on its own or is fixed has
// that box as its frame. Like <body> and <html>, the frame and the elements
// around it clip nothing (ADR-0016), so that only the window's scroll
// decides what can be read. Folds inside the frame still clip. shell.html is
// a long article, several screens high, in the frame that ?case= names.

/** shell.html's own script, as a site's would be. */
interface Fixture {
  fold(open: boolean): void
}

/** The measurer that the core's script tag created. */
interface Measured {
  KntntEngagementMetrics: { measurer: { inspect(): Inspection } }
}

/** Every default milestone, from docs/api-contracts.md. */
const milestones = [
  ...[10, 30, 60, 120, 300].map((value) => `readingTime ${value}`),
  ...[25, 50, 75, 90].map((value) => `readingRatio ${value}`),
  ...[25, 50, 75, 100].map((value) => `scrollDepth ${value}`),
]

const minutes = (n: number) => n * 60_000

/** The text element with `id` in an inspection. */
const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/** Opens shell.html with its article in the frame `name`. */
const openCase = (page: Page, name: string) => open(page, 'shell', { query: { case: name } })

/** Letters of the article's text that is not folded away, from the page's own text. */
const shownLetters = (page: Page) =>
  page.$$eval('#story :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)', (nodes) =>
    nodes
      .filter((node) => !node.closest('.fold'))
      .reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/**
 * Each text element's letters as the library counts them, and as the page's
 * own text has them, with none for the text in the fold, which is folded
 * away unless the fold is `open`.
 */
const counts = (page: Page, open = false) =>
  page.evaluate((open) => {
    const { measurer } = (window as unknown as Measured).KntntEngagementMetrics
    const text = measurer.inspect().text
    return {
      counted: text.map(({ letters }) => letters),
      own: text.map(({ node }) =>
        !open && node.closest('.fold')
          ? 0
          : (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0),
      ),
    }
  }, open)

/**
 * How far, in pixels, the library places the text from where the page shows
 * it: the largest difference between a text element's box in `inspect()`,
 * from its position cached in document coordinates and the window's scroll,
 * and its box as the page lays it out now, transform and all.
 */
const misplaced = (page: Page) =>
  page.evaluate(() => {
    const { measurer } = (window as unknown as Measured).KntntEngagementMetrics
    let most = 0
    for (const { node, letters, box } of measurer.inspect().text) {
      if (!letters) continue
      const rect = node.getBoundingClientRect()
      most = Math.max(most, Math.abs(box.top - rect.top), Math.abs(box.bottom - rect.bottom))
    }
    return most
  })

/** The milestones reported so far, in the order they were reported. */
const milestoneReports = async (page: Page) =>
  (await reports(page)).filter((report) => !report.startsWith('summary'))

test('app shell: all the text counts, and idling credits only what the window shows', async ({
  page,
}) => {
  await openCase(page, 'app')
  await record(page)
  const all = await shownLetters(page)

  // The window cannot scroll, so the zone is the whole window, but the text
  // below it in the box is not in the window and cannot be read.
  await page.clock.runFor(minutes(3))
  const idle = await inspect(page)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(idle.letters.total).toBe(all)
  expect(idle.metrics.readingRatio).toBeGreaterThan(0)
  expect(idle.metrics.readingRatio).toBeLessThan(0.25)
  expect(idle.metrics.scrollDepth).toBeLessThan(0.25)
  expect(
    (await reports(page)).filter((report) => /^(readingRatio|scrollDepth) /.test(report)),
  ).toEqual([])
})

for (const name of ['app', 'smooth']) {
  test(`${name}: a fold inside the frame still clips its text, and only its text`, async ({
    page,
  }) => {
    await openCase(page, name)
    const { counted, own } = await counts(page)
    expect(item(await inspect(page), 'folded')?.letters).toBe(0)
    expect(counted).toEqual(own)
    expect(counted.reduce((sum, letters) => sum + letters, 0)).toBe(await shownLetters(page))
  })
}

test('smooth-scroll wrapper: all the text counts, and a reader reads it to the end', async ({
  page,
}) => {
  await openCase(page, 'smooth')
  await record(page)
  const all = await shownLetters(page)
  const { height, maxScroll } = await viewport(page)
  expect(maxScroll).toBeGreaterThan(2 * height)

  // The wrapper clips the content to the window, but the text below the
  // window counts, and has not been seen.
  const start = await inspect(page)
  const { counted, own } = await counts(page)
  expect(counted).toEqual(own)
  expect(start.letters.total).toBe(all)
  expect(start.metrics.scrollDepth).toBeLessThan(0.25)

  // Long enough at each step for the text that moves into the zone to be
  // credited.
  for (let y = 0; y < maxScroll; y += 250) {
    await scrollTo(page, y)
    await page.clock.runFor(minutes(1))
  }
  await scrollTo(page, maxScroll)
  await page.clock.runFor(minutes(1))

  const read = await inspect(page)
  expect(read.letters.total).toBe(all)
  expect(read.metrics.readingRatio).toBeGreaterThanOrEqual(0.9)
  expect(read.metrics.scrollDepth).toBe(1)
  // Every milestone, and each of them once.
  expect((await milestoneReports(page)).sort()).toEqual([...milestones].sort())
})

test('smooth-scroll wrapper: the text keeps its place as the window scrolls and when measured again', async ({
  page,
}) => {
  await openCase(page, 'smooth')
  const all = await shownLetters(page)
  await scrollTo(page, 1000)

  // Measured at load, before the scroll: the transform moves the content up
  // as far as the window has scrolled, so its positions in document
  // coordinates still hold.
  expect(await misplaced(page)).toBeLessThan(1)

  // The fold opens below the window. The text changes size, so the size
  // observer measures it again, also while the window is scrolled, and the
  // folded text counts in full.
  await page.evaluate(() => (window as unknown as Fixture).fold(true))
  await expect.poll(async () => (await inspect(page)).letters.total).toBeGreaterThan(all)
  const opened = await counts(page, true)
  expect(opened.counted).toEqual(opened.own)
  expect(await misplaced(page)).toBeLessThan(1)

  // A new window height is measured again too.
  await page.setViewportSize({ width: 1024, height: 600 })
  await expect.poll(async () => (await inspect(page)).zone.bottom).toBe(600 * 0.8)
  expect(await misplaced(page)).toBeLessThan(1)
})
