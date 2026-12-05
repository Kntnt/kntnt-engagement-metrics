import { expect, type Page, test } from '@playwright/test'
import { inspect, open, type PageInspection, record, reports, seconds } from './helpers.js'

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

/** The default reading ratio milestones, from docs/api-contracts.md. */
const ratioMilestones = [25, 50, 75, 90].map((value) => `readingRatio ${value}`)

const minutes = (n: number) => n * 60_000

/** Letters as the library counts them in plain English text. */
const count = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Letters of the elements `selector` matches, from the page's own text. */
const letters = (page: Page, selector: string) =>
  page.$$eval(selector, (nodes) =>
    nodes.reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/**
 * Letters of the element `selector` matches whose box overlaps the box of
 * the element `clip` matches, from the page's own layout: from top to
 * bottom, for the lines that a clip from top to bottom shows, or sideways,
 * for the share of a line that a clip sideways shows. Each letter's box is
 * measured on its own, so this does not assume that letters are spread
 * evenly over the lines or over a line, as the library does.
 */
const lettersInside = (page: Page, selector: string, clip: string, axis: 'y' | 'x') =>
  page.$eval(
    selector,
    (node, [clip, start, end]) => {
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
          if (letter[start] < box[end] && letter[end] > box[start]) letters++
        }
      }
      return letters
    },
    axis === 'y' ? ([clip, 'top', 'bottom'] as const) : ([clip, 'left', 'right'] as const),
  )

/** Letters of `selector` on the lines that start above the bottom of `clip`. */
const lettersAbove = (page: Page, selector: string, clip: string) =>
  lettersInside(page, selector, clip, 'y')

/** Letters of `selector` whose boxes lie at least in part inside `clip` sideways. */
const lettersAcross = (page: Page, selector: string, clip: string) =>
  lettersInside(page, selector, clip, 'x')

/** Letters of the article's text whose box starts inside the window. */
const lettersInWindow = (page: Page) =>
  page.$$eval('article :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)', (nodes) =>
    nodes
      .filter((node) => node.getBoundingClientRect().top < window.innerHeight)
      .reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/** The text that is shown in every case: the title, the lead and the paragraph after the case. */
const shownText = (page: Page) => letters(page, '#title, #lead, #after')

/** The text element with `id` in an inspection. */
const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/** Opens clipped.html with the case `name` in place. */
const openCase = (page: Page, name: string) => open(page, 'clipped', { query: { case: name } })

/** Opens or closes the case's fold, as the page's own script does. */
const fold = (page: Page, open: boolean) =>
  page.evaluate((open) => (window as unknown as Fixture).fold(open), open)

/** Waits until the size observer has measured the text at `total` rendered letters. */
const rendered = (page: Page, total: number) =>
  expect.poll(async () => (await inspect(page)).letters.total).toBe(total)

/** Stops the page's clock, so that nothing is credited while the test looks. */
const pause = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now()))

/** The reading ratio milestones reported so far. */
const ratioReports = async (page: Page) =>
  (await reports(page)).filter((report) => report.startsWith('readingRatio'))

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
    await openCase(page, name)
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
  await openCase(page, 'preview')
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
    await openCase(page, name)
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

// A line that does not wrap counts the share of its width that the clips
// show, with its letters spread evenly over its width (ADR-0016).
for (const { name, how, clip } of [
  { name: 'ellipsis', how: 'its own clip, with an ellipsis', clip: '#clipped' },
  { name: 'truncate', how: 'a heading around its link, with an ellipsis', clip: '#clipped' },
  { name: 'clip', how: 'its own clip, without an ellipsis', clip: '#clipped' },
  { name: 'sideways', how: 'a box around it', clip: ':has(> #clipped)' },
]) {
  test(`a line that does not wrap, cut by ${how}, counts the letters that show`, async ({
    page,
  }) => {
    await openCase(page, name)
    await record(page)
    const shown = await shownText(page)
    const all = await letters(page, '#clipped')
    // The letters on the part of the line that the clip shows.
    const line = await lettersAcross(page, '#clipped', clip)
    expect(line).toBeGreaterThan(0)
    expect(line).toBeLessThan(all / 2)

    // About those letters count, and they are credited. The rest of the
    // line earns no reading time.
    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    const cut = item(credited, 'clipped')?.letters ?? 0
    expect(Math.abs(cut - line)).toBeLessThan(line * 0.15)
    expect(credited.stoppedBy).toBe('zone-empty')
    expect(credited.covered).toEqual([])
    expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
    expect(credited.letters.total).toBe(shown + cut)
    expect(credited.metrics.readingRatio).toBe(1)
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + cut), 6)
    expect(await ratioReports(page)).toEqual(ratioMilestones)
  })
}

test('a line in a box that scrolls on its own sideways counts the letters in view as it is scrolled', async ({
  page,
}) => {
  await openCase(page, 'scroll-sideways')
  const all = await letters(page, '#clipped')
  const atStart = await lettersAcross(page, '#clipped', '#clipped')
  expect(Math.abs((item(await inspect(page), 'clipped')?.letters ?? 0) - atStart)).toBeLessThan(
    atStart * 0.15,
  )

  // Scrolled sideways by more than its width, and measured again: about as
  // many letters as are now in view count.
  await page.$eval('#clipped', (node) => {
    node.scrollLeft = 400
  })
  await page.evaluate(() =>
    (window as unknown as Measured).KntntEngagementMetrics.measurer.rescan(),
  )
  const inView = await lettersAcross(page, '#clipped', '#clipped')
  expect(inView).toBeGreaterThan(0)
  expect(inView).toBeLessThan(all / 2)
  const scrolled = item(await inspect(page), 'clipped')?.letters ?? 0
  expect(Math.abs(scrolled - inView)).toBeLessThan(inView * 0.15)
})

test('a cut line widened until it fits counts all its letters, and its credit stays', async ({
  page,
}) => {
  await openCase(page, 'widen')
  await record(page)
  const shown = await shownText(page)
  const all = await letters(page, '#clipped')
  const line = await lettersAcross(page, '#clipped', '#clipped')
  expect(line).toBeGreaterThan(0)
  expect(line).toBeLessThan(all / 2)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  const cut = item(credited, 'clipped')?.letters ?? 0
  expect(Math.abs(cut - line)).toBeLessThan(line * 0.15)
  expect(credited.metrics.readingRatio).toBe(1)

  // Widened, the whole line shows. Its credit stays at its start, the rest
  // starts uncredited, and the reading ratio falls below its last milestone.
  await pause(page)
  await fold(page, true)
  await rendered(page, shown + all)
  const widened = await inspect(page)
  expect(widened.letters.credited).toBeCloseTo(shown + cut, 6)
  const [[start, end] = [Number.NaN, Number.NaN]] = item(widened, 'clipped')?.credited ?? []
  expect(start).toBe(0)
  expect(end).toBeCloseTo(cut / all, 6)
  expect(widened.metrics.readingRatio).toBeLessThan(0.9)

  // The rest is credited, and the ratio is back at 1 without any milestone
  // emitted twice.
  await page.clock.runFor(minutes(1))
  const read = await inspect(page)
  expect(read.stoppedBy).toBe('zone-empty')
  expect(read.covered).toEqual([])
  expect(item(read, 'clipped')?.credited).toEqual([[0, 1]])
  expect(read.letters.credited).toBeCloseTo(shown + all, 6)
  expect(read.metrics.readingRatio).toBe(1)
  expect(read.metrics.readingTime).toBeCloseTo(seconds(shown + all), 6)
  expect(await ratioReports(page)).toEqual(ratioMilestones)
})

for (const { name, how } of folded) {
  test(`text folded by ${how} is credited once opened, and once only`, async ({ page }) => {
    await openCase(page, name)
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
]) {
  test(`${how} counts all its letters`, async ({ page }) => {
    await openCase(page, name)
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
  await openCase(page, 'sr-part')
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
  await openCase(page, 'sr-element')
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
