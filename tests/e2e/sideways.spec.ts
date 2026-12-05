import { expect, type Page, test } from '@playwright/test'
import {
  countHitTests,
  hitTests,
  inspect,
  open,
  type PageInspection,
  record,
  reports,
  seconds,
} from './helpers.js'

// Text out of sight sideways, beside the window or beside a box around it
// that clips it sideways, is not rendered until more than half of it shows,
// and neither is text above the top of the page (ADR-0016). clipped.html
// and carousel.html fit in the window, so their zone is the whole window and
// all the text in sight is credited within a minute.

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

/** The text element with `id` in an inspection. */
const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/** The reading ratio milestones reported so far. */
const ratioReports = async (page: Page) =>
  (await reports(page)).filter((report) => report.startsWith('readingRatio'))

/** The text that clipped.html shows in every case: the title, the lead and the paragraph after the case. */
const shownText = (page: Page) => letters(page, '#title, #lead, #after')

/** Opens clipped.html with the case `name` in place. */
const openCase = (page: Page, name: string) => open(page, 'clipped', { query: { case: name } })

/** The heading that the cases at -9999px move out of sight. */
const heading = 'Skip straight to the content'

for (const [name, where] of [
  ['left', 'left of the window'],
  ['right', 'right of the window'],
  ['top', 'above the top of the page'],
]) {
  test(`a heading moved ${where} has no letters and covers nothing`, async ({ page }) => {
    await openCase(page, name)
    await record(page)
    const shown = await shownText(page)
    expect(count(heading)).toBe(24)

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(item(credited, 'clipped')?.letters).toBe(0)
    expect(credited.covered).toEqual([])
    // The paragraph after it, which the heading lies over, is credited in full.
    expect(item(credited, 'after')?.credited).toEqual([[0, 1]])
    expect(credited.letters.total).toBe(shown)
    expect(credited.metrics.readingRatio).toBe(1)
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown), 6)
    expect(await ratioReports(page)).toEqual(ratioMilestones)

    // Once the text is credited, an idle page makes no hit tests.
    await countHitTests(page)
    await page.clock.runFor(minutes(2))
    expect(await hitTests(page)).toBe(0)
  })
}

test('a span moved left of the window inside a paragraph adds no letters', async ({ page }) => {
  await openCase(page, 'left-part')
  const shown = await shownText(page)
  // The paragraph's letters that the eye sees.
  const visible = (await letters(page, '#clipped')) - (await letters(page, '#clipped span'))

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(visible)
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + visible), 6)
})

test('a heading whose text is moved aside by text-indent counts, as before', async ({ page }) => {
  // Its box stays in sight, so its letters count and are credited, though
  // nobody can see them. Finding the text's own position would cost more
  // than it saves (ADR-0016).
  await openCase(page, 'indent')
  const shown = await shownText(page)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(count(heading))
  expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + count(heading)), 6)
})

test('a paragraph wider than the window counts all its letters', async ({ page }) => {
  await openCase(page, 'wide')
  const shown = await shownText(page)
  const all = await letters(page, '#clipped')
  const { width, window } = await page.$eval('#clipped', (node) => ({
    width: node.getBoundingClientRect().width,
    window: innerWidth,
  }))
  expect(width).toBeGreaterThan(window)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(all)
  expect(credited.covered).toEqual([])
  expect(credited.letters.total).toBe(shown + all)
  expect(credited.metrics.readingRatio).toBe(1)
})

/**
 * Moves clipped.html's panel so that `share` of its width lies beside the
 * window, as the page's own script would slide it in.
 */
const slide = (page: Page, share: number) =>
  page.$eval(
    '.fold',
    (panel, share) => {
      ;(panel as HTMLElement).style.transform = `translateX(${share * 100}%)`
    },
    share,
  )

/**
 * Lets the browser render and deliver what its observers saw. Waited for in
 * real time, because the page's clock, timers and animation frames are fake.
 */
const rendered = (page: Page) => page.waitForTimeout(250)

test('a fixed panel that slides in counts once more than half of it is in, and is credited', async ({
  page,
}) => {
  await openCase(page, 'panel')
  await record(page)
  const shown = await shownText(page)
  const panel = await letters(page, '#clipped')
  await page.clock.runFor(minutes(1))
  expect(item(await inspect(page), 'clipped')?.letters).toBe(0)

  // 40 % of it in, which changes no size.
  await slide(page, 0.6)
  await rendered(page)
  expect(item(await inspect(page), 'clipped')?.letters).toBe(0)
  // 60 % in.
  await slide(page, 0.4)
  await expect.poll(async () => item(await inspect(page), 'clipped')?.letters).toBe(panel)

  // The covered-text check samples it where it shows now, on top, so its own
  // text is not taken to be covered.
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + panel), 6)
})

/** carousel.html's own script, as a site's would be. */
interface Carousel {
  show(index: number): void
}

/** Opens carousel.html with the carousel `name`, which moves only when the test moves it, at once. */
const openCarousel = (page: Page, name: string) =>
  open(page, 'carousel', { query: { case: name, autoplay: '0', transition: '0' } })

/** Moves the carousel to slide `index`, from 0, or a share of the way to the next. */
const show = (page: Page, index: number) =>
  page.evaluate((index) => (window as unknown as Carousel).show(index), index)

/** The letters of each slide's caption, as the library counts them. */
const captions = async (page: Page) =>
  (await inspect(page)).text.filter(({ id }) => id.startsWith('caption-')).map((t) => t.letters)

for (const { name, how, partly } of [
  { name: 'transform', how: 'a carousel narrower than the window', partly: true },
  { name: 'scroll-snap', how: 'a scroll-snap carousel', partly: false },
  { name: 'wide', how: 'a carousel as wide as the window', partly: true },
]) {
  test(`${how}: only the shown slide counts, and it is credited`, async ({ page }) => {
    await openCarousel(page, name)
    const first = await letters(page, '#caption-1')
    expect(await captions(page)).toEqual([first, 0, 0, 0])

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(item(credited, 'caption-1')?.credited).toEqual([[0, 1]])
    expect(credited.covered).toEqual([])
    expect(credited.metrics.readingRatio).toBe(1)

    // Once it is credited, an idle page makes no hit tests.
    await countHitTests(page)
    await page.clock.runFor(minutes(2))
    expect(await hitTests(page)).toBe(0)
  })

  test(`${how}: the next slide counts once more than half of it is in, and the shown one stops`, async ({
    page,
  }) => {
    await openCarousel(page, name)
    const [first, second] = [await letters(page, '#caption-1'), await letters(page, '#caption-2')]
    await page.clock.runFor(minutes(1))
    const before = (await inspect(page)).metrics.readingTime

    // 40 % of the next slide in, which changes no size. A scroll-snap
    // carousel snaps to whole slides.
    if (partly) {
      await show(page, 0.4)
      await rendered(page)
      expect(await captions(page)).toEqual([first, 0, 0, 0])
    }
    await show(page, partly ? 0.6 : 1)
    await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
    await page.clock.runFor(minutes(1))
    const read = await inspect(page)
    expect(item(read, 'caption-2')?.credited).toEqual([[0, 1]])
    expect(read.metrics.readingTime).toBeCloseTo(before + seconds(second), 6)

    // Moved back, the first slide keeps its credit, and the clock does not
    // run for it.
    await show(page, 0)
    await expect.poll(() => captions(page)).toEqual([first, 0, 0, 0])
    const back = await inspect(page)
    expect(item(back, 'caption-1')?.credited).toEqual([[0, 1]])
    expect(back.stoppedBy).toBe('zone-empty')
    await page.clock.runFor(minutes(1))
    expect((await inspect(page)).metrics.readingTime).toBeCloseTo(read.metrics.readingTime, 6)
  })
}

test('a carousel that shows less than half of the next slide does not count it', async ({
  page,
}) => {
  await openCarousel(page, 'peek')
  const first = await letters(page, '#caption-1')
  expect(await captions(page)).toEqual([first, 0, 0, 0])
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
})

test('a carousel moved by a transition counts the slide it moves to', async ({ page }) => {
  // The transition runs in real time, and the observer reports the slides
  // crossing half of their width while they move.
  await open(page, 'carousel', { query: { autoplay: '0', transition: '500' } })
  const second = await letters(page, '#caption-2')
  await show(page, 1)
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

/** The measurements of the geometry since countMeasurements(), once the test counts them. */
interface Measurements {
  measurements: number
}

/**
 * Counts the geometry's measurements from now on, by counting how often the
 * document's scroll height is read: once in every measurement, and nowhere
 * else in the core.
 */
const countMeasurements = (page: Page) =>
  page.evaluate(() => {
    const counted = window as unknown as Measurements
    const html = document.documentElement
    const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
    counted.measurements = 0
    Object.defineProperty(html, 'scrollHeight', {
      configurable: true,
      get() {
        counted.measurements++
        return height?.get?.call(html)
      },
    })
  })

test('scrolling a long article to the bottom and back measures nothing', async ({ page }) => {
  // Most reports would come from text that keeps its place sideways while
  // the window scrolls, and must not lead to a measurement. Before text out
  // of sight was left out, scrolling measured nothing either.
  await open(page, 'article')
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  await rendered(page)
  await countMeasurements(page)
  for (const y of [...Array(21).keys(), ...[...Array(20).keys()].reverse()]) {
    await page.evaluate(
      (target) =>
        new Promise<void>((resolve) => {
          if (Math.abs(window.scrollY - target) < 1) return resolve()
          window.addEventListener('scroll', () => resolve(), { once: true })
          window.scrollTo(0, target)
        }),
      (end * y) / 20,
    )
  }
  await rendered(page)
  expect(await page.evaluate(() => (window as unknown as Measurements).measurements)).toBe(0)
})
