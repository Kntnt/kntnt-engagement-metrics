import { expect, type Page, test } from '@playwright/test'
import {
  count,
  inspect,
  item,
  letters,
  minutes,
  open,
  openCase,
  ratioMilestones,
  ratioReports,
  record,
  seconds,
} from './helpers.js'

// Text that an element's overflow clips away is not rendered, and partly
// clipped text counts its visible share (ADR-0016). clipped.html fits in the
// window, also with its case opened, so its zone is the whole window and all
// its visible text is credited within a minute.

/** clipped.html's own script, as a site's would be. */
interface Fixture {
  fold(open: boolean): void
}

/** The measurer that the core's script tag created. */
interface Measured {
  KntntEngagementMetrics: { measurer: { rescan(): void } }
}

/**
 * Letters of `selector` on the lines that start above the bottom of `clip`,
 * from the page's own layout: the lines that a clip from top to bottom
 * shows. Each letter's box is measured on its own, so this does not assume
 * that letters are spread evenly over the lines, as the library does.
 */
const lettersAbove = (page: Page, selector: string, clip: string) =>
  page.$eval(
    selector,
    (node, clip) => {
      const box = document.querySelector(clip)?.getBoundingClientRect() ?? new DOMRect()
      const range = document.createRange()
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      let letters = 0
      while (walker.nextNode()) {
        const text = walker.currentNode as Text
        for (let i = 0; i < text.length; i++) {
          if (!/[\p{L}\p{N}]/u.test(text.data.charAt(i))) continue
          range.setStart(text, i)
          range.setEnd(text, i + 1)
          const letter = range.getBoundingClientRect()
          if (letter.top < box.bottom && letter.bottom > box.top) letters++
        }
      }
      return letters
    },
    clip,
  )

/** Letters of the article's text whose box starts inside the window. */
const lettersInWindow = (page: Page) =>
  page.$$eval('article :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)', (nodes) =>
    nodes
      .filter((node) => node.getBoundingClientRect().top < window.innerHeight)
      .reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/** The text that is shown in every case: the title, the lead and the paragraph after the case. */
const shownText = (page: Page) => letters(page, '#title, #lead, #after')

/** Opens or closes the case's fold, as the page's own script does. */
const fold = (page: Page, open: boolean) =>
  page.evaluate((open) => (window as unknown as Fixture).fold(open), open)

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

/** The folded cases, with the letters of the text in them that is shown while they are folded. */
const folded = [
  { name: 'max-height', how: 'a container with max-height: 0', shown: 0 },
  { name: 'height', how: 'a container with height: 0', shown: 0 },
  { name: 'grid', how: 'a child that clips, in a grid row of 0fr', shown: 0 },
  {
    name: 'item',
    how: 'a container with max-height: 0 inside a list item',
    shown: count('When does the timetable change?'),
  },
]

for (const { name, how, shown: question } of folded) {
  test(`text folded by ${how} earns nothing, and the text after it is not covered`, async ({
    page,
  }) => {
    await openCase(page, 'clipped', name)
    await record(page)
    const shown = (await shownText(page)) + question

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(credited.stoppedBy).toBe('zone-empty')
    expect(credited.covered).toEqual([])
    expect(item(credited, 'clipped')?.letters).toBe(question)
    expect(item(credited, 'after')?.credited).toEqual([[0, 1]])
    expect(credited.letters.total).toBe(shown)
    expect(credited.letters.credited).toBeCloseTo(shown, 6)
    expect(credited.metrics.readingRatio).toBe(1)
    // Only the visible text earned reading time.
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown), 6)
    expect(await ratioReports(page)).toEqual(ratioMilestones)
  })
}

test('a "Read more" preview counts the lines it shows, and once opened the rest is credited', async ({
  page,
}) => {
  await openCase(page, 'clipped', 'preview')
  await record(page)
  const shown = await shownText(page)
  const all = await letters(page, '#clipped')
  // The letters on the two lines the preview shows.
  const lines = await lettersAbove(page, '#clipped', '.fold')
  expect(lines).toBeGreaterThan(0)
  expect(lines).toBeLessThan(all / 2)

  // About the letters of the two lines count, and they are credited. The
  // lines it hides do not cover the text after it.
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  const preview = item(credited, 'clipped')?.letters ?? 0
  expect(Math.abs(preview - lines)).toBeLessThan(lines * 0.15)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.covered).toEqual([])
  expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
  expect(item(credited, 'after')?.credited).toEqual([[0, 1]])
  expect(credited.letters.total).toBe(shown + preview)
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + preview), 6)

  // Opened, the paragraph's credit stays, the rest starts uncredited, and
  // the reading ratio falls.
  await pause(page)
  await fold(page, true)
  await rendered(page, shown + all)
  const opened = await inspect(page)
  expect(opened.letters.credited).toBeCloseTo(shown + preview, 6)
  expect(opened.metrics.readingRatio).toBeLessThan(0.75)

  // The rest is credited, and the ratio is back at 1 without any milestone
  // emitted twice.
  await page.clock.runFor(minutes(1))
  const read = await inspect(page)
  expect(read.stoppedBy).toBe('zone-empty')
  expect(read.covered).toEqual([])
  expect(read.letters.credited).toBeCloseTo(shown + all, 6)
  expect(read.metrics.readingRatio).toBe(1)
  expect(read.metrics.readingTime).toBeCloseTo(seconds(shown + all), 6)
  expect(await ratioReports(page)).toEqual(ratioMilestones)
})

for (const { name, how, clip } of [
  { name: 'clamp', how: 'its own -webkit-line-clamp', clip: '#clipped' },
  { name: 'own-max-height', how: 'its own max-height', clip: '#clipped' },
  { name: 'float', how: 'a container, with a float running on below it', clip: '.fold' },
  { name: 'scroller', how: 'a container that scrolls on its own', clip: '.fold' },
]) {
  test(`a paragraph cut to two lines by ${how} counts the letters of those lines`, async ({
    page,
  }) => {
    await openCase(page, 'clipped', name)
    const shown = await shownText(page)
    const lines = await lettersAbove(page, '#clipped', clip)
    expect(lines).toBeGreaterThan(0)
    expect(lines).toBeLessThan((await letters(page, '#clipped')) / 2)

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    const teaser = item(credited, 'clipped')?.letters ?? 0
    expect(Math.abs(teaser - lines)).toBeLessThan(lines * 0.15)
    expect(credited.stoppedBy).toBe('zone-empty')
    expect(credited.covered).toEqual([])
    expect(credited.letters.total).toBe(shown + teaser)
    expect(credited.metrics.readingRatio).toBe(1)
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + teaser), 6)
  })
}

for (const { name, how } of folded) {
  test(`text folded by ${how} is credited once opened, and once only`, async ({ page }) => {
    await openCase(page, 'clipped', name)
    await record(page)
    const shown = await shownText(page)
    const all = await letters(page, '#clipped')
    const closed = shown + (folded.find((fold) => fold.name === name)?.shown ?? 0)
    await rendered(page, closed)

    // Opened, its text is available, and it is credited.
    await fold(page, true)
    await rendered(page, shown + all)
    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(credited.stoppedBy).toBe('zone-empty')
    expect(credited.covered).toEqual([])
    expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
    expect(credited.letters.credited).toBeCloseTo(shown + all, 6)
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + all), 6)

    // Folded again, it leaves both sides of the reading ratio, and its
    // credit waits.
    await fold(page, false)
    await rendered(page, closed)
    const refolded = await inspect(page)
    expect(refolded.letters.credited).toBeCloseTo(closed, 6)
    expect(refolded.metrics.readingRatio).toBe(1)

    // Opened again, it is still credited, and the clock does not start for it.
    await fold(page, true)
    await rendered(page, shown + all)
    const reopened = await inspect(page)
    expect(reopened.stoppedBy).toBe('zone-empty')
    expect(reopened.letters.credited).toBeCloseTo(shown + all, 6)
    await page.clock.runFor(minutes(1))
    const after = await inspect(page)
    expect(after.metrics.readingTime).toBeCloseTo(credited.metrics.readingTime, 6)
    expect(after.metrics.readingRatio).toBe(1)
    expect(await ratioReports(page)).toEqual(ratioMilestones)
  })
}

for (const { name, how, wider } of [
  { name: 'inline', how: 'text in an inline element with overflow: hidden' },
  { name: 'contents', how: 'text in an element with display: contents and overflow: hidden' },
  { name: 'bordered', how: 'text in a bordered paragraph whose overflow: hidden cuts nothing' },
  // The glyphs run past a line box with a tight line height, and in Chromium
  // they count in a box's scroll height and make an inline box taller than
  // its line. A clip that cuts away only that, less than half a line, cuts
  // nothing.
  { name: 'tight-text', how: 'a heading that clips its own text at a tight line height' },
  { name: 'tight-link', how: 'a link in a heading that clips it at a tight line height' },
  // Text that wraps keeps all its letters, though its content is wider than
  // its box, and a line that does not wrap but fits has nothing to cut.
  {
    name: 'address',
    how: 'a paragraph that wraps, clipping an address that runs past its edge,',
    wider: true,
  },
  { name: 'fits', how: 'a line in italics that does not wrap but fits its box', wider: false },
  // A line that does not wrap, cut short sideways, counts all its letters
  // too (ADR-0016): what a clip cuts sideways is left out only of text out of
  // sight, with no more than half of its box showing.
  { name: 'ellipsis', how: 'a line cut short by its own clip with an ellipsis', wider: true },
  { name: 'clip', how: 'a line cut short by its own clip without an ellipsis', wider: true },
  { name: 'truncate', how: 'a link in a heading cut short with an ellipsis', wider: true },
  { name: 'sideways', how: 'a line cut short by a box around it', wider: true },
  { name: 'scroll-sideways', how: 'a line in a box that scrolls on its own sideways', wider: true },
]) {
  test(`${how} counts all its letters`, async ({ page }) => {
    await openCase(page, 'clipped', name)
    const shown = await shownText(page)
    const all = await letters(page, '#clipped')
    if (wider !== undefined) {
      const [box, content] = await page.$eval('#clipped', (node) => [
        node.clientWidth,
        node.scrollWidth,
      ])
      expect(content > box).toBe(wider)
    }
    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(item(credited, 'clipped')?.letters).toBe(all)
    expect(credited.covered).toEqual([])
    expect(credited.letters.total).toBe(shown + all)
    expect(credited.letters.credited).toBeCloseTo(shown + all, 6)
  })
}

// Text for screen readers only is hidden from the eye, and the metrics model
// a sighted reader (ADR-0016). The usual class clips it to a box of 1 px.

test('text for screen readers only inside a paragraph does not count', async ({ page }) => {
  await openCase(page, 'clipped', 'sr-part')
  await record(page)
  const shown = await shownText(page)
  // The paragraph's letters that the eye sees.
  const visible = (await letters(page, '#clipped')) - (await letters(page, '#clipped .sr-only'))

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(visible)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.covered).toEqual([])
  expect(credited.letters.total).toBe(shown + visible)
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + visible), 6)
  expect(await ratioReports(page)).toEqual(ratioMilestones)
})

test('a paragraph for screen readers only has no letters, and covers nothing', async ({ page }) => {
  await openCase(page, 'clipped', 'sr-element')
  await record(page)
  const shown = await shownText(page)

  // Its box of 1 px could never be credited: it is too low for the
  // covered-text check to hit, so it would be marked covered and hold the
  // reading ratio below 1.
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(0)
  expect(credited.stoppedBy).toBe('zone-empty')
  expect(credited.covered).toEqual([])
  expect(credited.letters.total).toBe(shown)
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown), 6)
  expect(await ratioReports(page)).toEqual(ratioMilestones)
})

for (const style of [
  'html { height: 100%; overflow: hidden }',
  'html, body { height: 100%; overflow: hidden }',
]) {
  test(`${style} changes no figure`, async ({ page }) => {
    // The article is taller than the window, so a clip at the window's
    // height would cut it.
    await open(page, 'article')
    const before = await inspect(page)
    expect(before.letters.total).toBeGreaterThan(await lettersInWindow(page))

    // Measured again at once, so that the test does not wait for the size
    // observer to see the change.
    await page.addStyleTag({ content: style })
    await page.evaluate(() =>
      (window as unknown as Measured).KntntEngagementMetrics.measurer.rescan(),
    )
    const after = await inspect(page)
    expect(after.text.map(({ letters }) => letters)).toEqual(
      before.text.map(({ letters }) => letters),
    )
    expect(after.letters.total).toBe(before.letters.total)
  })
}
