import { expect, type Page, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import {
  box,
  inspect,
  lettersIn,
  open,
  type PageInspection,
  record,
  reports,
  scrollTo,
  viewport,
} from './helpers.js'

// A page whose text is all in a box that scrolls on its own, its content
// higher than the box, or is fixed, and is at least half the window high,
// has that box as its frame. Like <body> and <html>, the frame and the
// elements around it clip nothing (ADR-0016), so that only the window's
// scroll decides what can be read. Folds inside the frame still clip, and
// so does a smaller box around all the text, or a wrapper that never scrolls.
// shell.html is a long article, several screens high, in the box that
// ?case= names.

/** shell.html's own script, as a site's would be. */
interface Fixture {
  fold(open: boolean): void
}

/** The measurer that the core's script tag created. */
interface Measured {
  KntntEngagementMetrics: { measurer: { inspect(): Inspection } }
}

/** The page's count of the covered-text check's hit tests, once the test counts them. */
interface HitTests {
  hitTests: number
}

/** Every default milestone, from docs/api-contracts.md. */
const milestones = [
  ...[10, 30, 60, 120, 300].map((value) => `readingTime ${value}`),
  ...[25, 50, 75, 90].map((value) => `readingRatio ${value}`),
  ...[25, 50, 75, 100].map((value) => `scrollDepth ${value}`),
]

const minutes = (n: number) => n * 60_000

/**
 * About the letters in half a line of shell.html's article, whose column
 * holds some 60 on a line: more than a clip that cuts away less than half
 * the font size, and so cuts nothing, can add to a paragraph.
 */
const halfLine = 30

/** The text element with `id` in an inspection. */
const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/** Opens shell.html with its article in the box `name`. */
const openCase = (page: Page, name: string) => open(page, 'shell', { query: { case: name } })

/** Letters as the library counts them in plain English text. */
const count = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Letters of the article's text that is not folded away, from the page's own text. */
const shownLetters = async (page: Page) =>
  count(
    await page.$$eval(
      '#story :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)',
      (nodes) =>
        nodes
          .filter((node) => !node.closest('.fold'))
          .map((node) => node.textContent)
          .join(' '),
    ),
  )

/**
 * Each text element's letters as the library counts them, and as the page's
 * own text has them, with none for the text in the fold, which is folded
 * away unless the fold is `open`.
 */
const counts = async (page: Page, open = false) => {
  const text = await page.evaluate((open) => {
    const { measurer } = (window as unknown as Measured).KntntEngagementMetrics
    return measurer.inspect().text.map(({ node, letters }) => ({
      letters,
      own: !open && node.closest('.fold') ? '' : (node.textContent ?? ''),
    }))
  }, open)
  return {
    counted: text.map(({ letters }) => letters),
    own: text.map(({ own }) => count(own)),
  }
}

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

test('a small box that scrolls on its own around the only text cuts it to its view', async ({
  page,
}) => {
  await openCase(page, 'small')
  // The letters in the box's view, from the page's own layout.
  const shown = await lettersIn(page, await box(page, '#small'))
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan((await shownLetters(page)) * 0.75)

  // The text below the box's view neither counts nor lies over the page as
  // a covered strip, so the text in view is credited in full.
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(Math.abs(credited.letters.total - shown)).toBeLessThan(1)
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
})

test('a fold that scrolls on its own around all the text clips it away', async ({ page }) => {
  await openCase(page, 'auto-fold')
  const folded = await inspect(page)
  expect(folded.text.length).toBeGreaterThan(0)
  expect(folded.letters.total).toBe(0)
  expect(folded.covered).toEqual([])
})

// overflow-x: hidden alone, and a clearfix's overflow: auto, make overflow-y
// compute to auto. A wrapper with either around all the text, which nothing
// limits in height, never scrolls, so it is not the page's frame, and the
// "Read more" preview around it still clips.
for (const name of ['x-hidden', 'clearfix']) {
  test(`${name}: a wrapper that never scrolls, in a preview around all the text, is not the frame`, async ({
    page,
  }) => {
    await openCase(page, name)
    // The letters in the preview's view, from the page's own layout.
    const shown = await lettersIn(page, await box(page, '#preview'))
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan((await shownLetters(page)) * 0.5)

    // The window cannot scroll, so the zone is the whole window, and all
    // the text in the preview's view is credited within a minute.
    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    // A clip that cuts away less than half the font size cuts nothing, so
    // the paragraph the preview's edge cuts may count up to half a line
    // more, and text shown over at most 1 px a letter or so less.
    expect(credited.letters.total).toBeGreaterThan(shown - 2)
    expect(credited.letters.total).toBeLessThan(shown + halfLine)
    // The text the preview hides does not lie below it as covered strips.
    expect(credited.covered).toEqual([])
    expect(credited.metrics.readingRatio).toBe(1)
    expect(credited.metrics.scrollDepth).toBe(1)
  })
}

test("app shell: no sliver of text at the window's bottom edge is taken to be covered", async ({
  page,
}) => {
  // The text runs on past the window's bottom from a top at a fraction of
  // a pixel, so the last 20 px strip that the covered-text check samples
  // there can be thinner than a pixel.
  await openCase(page, 'app')
  expect((await inspect(page)).covered).toEqual([])

  // With nothing covered, the check stops once the text in the window is
  // credited, and an idle page makes no more hit tests.
  await page.clock.runFor(minutes(3))
  const idle = await inspect(page)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(idle.covered).toEqual([])
  await page.evaluate(() => {
    const counted = window as unknown as HitTests
    const hitTest = document.elementFromPoint.bind(document)
    counted.hitTests = 0
    document.elementFromPoint = (x, y) => {
      counted.hitTests++
      return hitTest(x, y)
    }
  })
  await page.clock.runFor(minutes(2))
  expect(await page.evaluate(() => (window as unknown as HitTests).hitTests)).toBe(0)
})
