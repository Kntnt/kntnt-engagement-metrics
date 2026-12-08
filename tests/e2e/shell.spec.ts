import type { Inspection } from '../../packages/core/src/types.js'
import {
  box,
  count,
  countHitTests,
  countMeasurements,
  creditedIn,
  hitTests,
  inspect,
  item,
  lettersIn,
  measurements,
  minutes,
  open,
  openCase,
  readingSpeed,
  readingZone,
  record,
  reports,
  scrollTo,
  viewport,
} from './helpers.js'
import { expect, type Page, test } from './test.js'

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

/** Every default milestone, from docs/api-contracts.md. */
const milestones = [
  ...[10, 30, 60, 120, 300].map((value) => `readingTime ${value}`),
  ...[25, 50, 75, 90].map((value) => `readingRatio ${value}`),
  ...[25, 50, 75, 100].map((value) => `scrollDepth ${value}`),
]

/**
 * About the letters in half a line of shell.html's article, whose column
 * holds some 60 on a line: more than a clip that cuts away less than half
 * the font size, and so cuts nothing, can add to a paragraph.
 */
const halfLine = 30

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
  await openCase(page, 'shell', 'app')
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
    await openCase(page, 'shell', name)
    const { counted, own } = await counts(page)
    expect(item(await inspect(page), 'folded')?.letters).toBe(0)
    expect(counted).toEqual(own)
    expect(counted.reduce((sum, letters) => sum + letters, 0)).toBe(await shownLetters(page))
  })
}

test('smooth-scroll wrapper: all the text counts, and a reader reads it to the end', async ({
  page,
}) => {
  await openCase(page, 'shell', 'smooth')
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
  await openCase(page, 'shell', 'smooth')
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
  await openCase(page, 'shell', 'small')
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
  await openCase(page, 'shell', 'auto-fold')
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
    await openCase(page, 'shell', name)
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
  await openCase(page, 'shell', 'app')
  expect((await inspect(page)).covered).toEqual([])

  // With nothing covered, the check stops once the text in the window is
  // credited, and an idle page makes no more hit tests.
  await page.clock.runFor(minutes(3))
  const idle = await inspect(page)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(idle.covered).toEqual([])
  await countHitTests(page)
  await page.clock.runFor(minutes(2))
  expect(await hitTests(page)).toBe(0)
})

// app-shell.html puts the article in an app shell whose frame is shorter
// than the window: a header 60 px high and a bottom bar 56 px high stay in
// the window, and the frame between them is 768 − 60 − 56 = 652 px high,
// from 60 to 712. Where the page has a frame, the reading zone ends at the
// frame's edges (ADR-0016), so the text whose boxes run on past the frame,
// under the bars, is neither credited nor checked for covering.

/** app-shell.html's own script, as an app's would be. */
interface Shell {
  bar(show: boolean): void
}

/** The window's height, the header's and where the bottom bar starts, from app-shell.html's styles. */
const height = 768
const header = 60
const bar = 712

test('app shell with bars inside the window: the zone ends at the frame, and an idle page stops checking', async ({
  page,
}) => {
  await open(page, 'app-shell')

  // The window cannot scroll, so the usual zone is the whole window, and cut
  // to the frame it ends at the bars. The check samples none of the text
  // under the bottom bar, so it finds nothing covered.
  const start = await inspect(page)
  expect(start.zone.top).toBeCloseTo(header, 0)
  expect(start.zone.bottom).toBeCloseTo(bar, 0)
  expect(start.covered).toEqual([])
  expect(await lettersIn(page, [bar, height])).toBeGreaterThan(0)

  // Idle, the text in the frame is credited, and the text under the bottom
  // bar earns nothing.
  await page.clock.runFor(minutes(3))
  const idle = await inspect(page)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(idle.covered).toEqual([])
  expect(await creditedIn(page, [bar, height])).toBeLessThan(1)
  expect(await creditedIn(page, [header, bar])).toBeCloseTo(await lettersIn(page, [header, bar]), 0)

  // Once the text in the frame is credited, an idle page makes no hit tests.
  await countHitTests(page)
  await page.clock.runFor(minutes(2))
  expect(await hitTests(page)).toBe(0)
})

test('app shell: text scrolled under the header inside the window earns nothing', async ({
  page,
}) => {
  await open(page, 'app-shell')
  // The visitor scrolls the frame, which the core does not follow, and the
  // window's size event measures the text again where the frame shows it,
  // some of it now under the header.
  await page.evaluate(() => {
    document.getElementById('frame')?.scrollTo(0, 400)
    window.dispatchEvent(new Event('resize'))
  })
  const scrolled = await inspect(page)
  expect(scrolled.zone.top).toBeCloseTo(header, 0)
  expect(scrolled.covered).toEqual([])
  expect(await lettersIn(page, [0, header])).toBeGreaterThan(0)

  await page.clock.runFor(minutes(3))
  expect((await inspect(page)).covered).toEqual([])
  expect(await creditedIn(page, [0, header])).toBeLessThan(1)
  expect(await creditedIn(page, [bar, height])).toBeLessThan(1)
  expect(await creditedIn(page, [header, bar])).toBeCloseTo(await lettersIn(page, [header, bar]), 0)
})

test("app shell: no sliver of text at the frame's bottom edge is taken to be covered", async ({
  page,
}) => {
  await open(page, 'app-shell')
  // Wherever the frame is scrolled to, the text runs on past its bottom edge
  // from a top at some fraction of a pixel, so the last 20 px strip that the
  // covered-text check samples there can be thinner than a pixel, with the
  // bottom bar right below it.
  const found: string[] = []
  for (let y = 0; y <= 200; y++) {
    await page.evaluate((y) => {
      document.getElementById('frame')?.scrollTo(0, y)
      window.dispatchEvent(new Event('resize'))
    }, y)
    const { covered } = await inspect(page)
    if (covered.length) found.push(`${y}: ${JSON.stringify(covered)}`)
  }
  expect(found).toEqual([])
})

test("app shell: when the bottom bar collapses, the zone reaches the frame's new bottom edge", async ({
  page,
}) => {
  await open(page, 'app-shell')
  expect((await inspect(page)).zone.bottom).toBeCloseTo(bar, 0)

  // The bar collapses, which resizes the frame but not the text or the
  // document, and the frame now reaches the window's bottom edge.
  await page.evaluate(() => (window as unknown as Shell).bar(false))
  await expect.poll(async () => (await inspect(page)).zone.bottom).toBeCloseTo(height, 0)

  // The text that the bar hid is read too.
  await page.clock.runFor(minutes(3))
  expect(await creditedIn(page, [bar, height])).toBeCloseTo(await lettersIn(page, [bar, height]), 0)

  // Shown again, the bar ends the zone again.
  await page.evaluate(() => (window as unknown as Shell).bar(true))
  await expect.poll(async () => (await inspect(page)).zone.bottom).toBeCloseTo(bar, 0)
})

/**
 * Moves app-shell.html's article out of its frame into a new one, as an app
 * might when it changes its layout: a box fixed to the whole window that
 * scrolls on its own and is narrower than the article, so that the text
 * changes size and the core measures it, and finds the new frame.
 *
 * @param parent - Where the new frame goes: the body, or the former frame.
 */
const moveToNewFrame = async (page: Page, parent: string) => {
  await page.evaluate((selector) => {
    const frame = document.createElement('div')
    frame.id = 'new-frame'
    frame.style.cssText =
      'position: fixed; top: 0; bottom: 0; left: 0; width: 600px; overflow-y: auto; background: #fff'
    frame.append(document.getElementById('story') as Element)
    document.querySelector(selector)?.append(frame)
  }, parent)
  // The new frame fills the window's height, and the zone with it.
  await expect.poll(async () => (await inspect(page)).zone).toEqual({ top: 0, bottom: height })
}

/** Waits for the page to render, which delivers what the size observer saw. */
const rendered = (page: Page) => page.waitForTimeout(250)

/** Sets the width of the element `selector` matches, once for each of `widths`, a render apart. */
const resize = async (page: Page, selector: string, widths: string[]) => {
  for (const width of widths) {
    await page.evaluate(
      ([selector, value]) => {
        ;(document.querySelector(selector) as HTMLElement).style.width = value
      },
      [selector, width] as const,
    )
    await rendered(page)
  }
}

test('app shell: a frame that no longer holds the text measures nothing as it changes size', async ({
  page,
}) => {
  await open(page, 'app-shell')
  await moveToNewFrame(page, 'body')
  await rendered(page)
  await countMeasurements(page)

  // The former frame, now empty, changes size, as an app's layout may. It
  // holds none of the text, so the text is not measured again.
  await resize(page, '#frame', ['50%', '70%', '40%', '90%'])
  expect(await measurements(page)).toBe(0)

  // The new frame is watched: a bar that takes the bottom of the window
  // resizes it, and the zone ends at its new bottom edge.
  await page.evaluate(() => {
    ;(document.getElementById('new-frame') as HTMLElement).style.bottom = '100px'
  })
  await expect.poll(async () => (await inspect(page)).zone.bottom).toBe(height - 100)
  expect(await measurements(page)).toBeGreaterThan(0)
})

test('app shell: a text root that was the frame is still watched once it no longer is', async ({
  page,
}) => {
  // The frame is the text root, until a new frame inside it takes the text.
  await open(page, 'app-shell', { config: { root: '#frame' } })
  await moveToNewFrame(page, '#frame')
  await rendered(page)
  await countMeasurements(page)

  // The text root changes size, which may move the text, and the text is
  // measured again.
  await resize(page, '#frame', ['50%'])
  expect(await measurements(page)).toBeGreaterThan(0)
})

test('a frame that is not fixed, in a window that scrolls, moves the zone with it', async ({
  page,
}) => {
  // The header, the frame at 80 % of the window's height, 614.4 px, the
  // bottom bar and a footer follow one another down the page, so the frame
  // is 60 to 674.4 in the document.
  await open(page, 'app-shell', { query: { case: 'scrolling-window' } })
  const frameBottom = header + 0.8 * height

  // At the top, the zone reaches the window's top edge and is cut to the
  // frame below the header. Its bottom, at 80 % of the window, is above the
  // frame's.
  const top = await inspect(page)
  expect(top.zone.top).toBeCloseTo(header, 0)
  expect(top.zone.bottom).toBeCloseTo(0.8 * height, 0)

  // Scrolled down, the frame moves up with the page, and the zone ends at
  // the frame's bottom, wherever the window is. Nothing is measured again
  // in between: the frame's box follows the scroll. Within a pixel, for the
  // frame's height is read in whole pixels.
  for (const y of [200, 400]) {
    await scrollTo(page, y)
    expect(Math.abs((await box(page, '#frame'))[1] - (frameBottom - y))).toBeLessThan(1)
    const { zone } = await inspect(page)
    expect(zone.top).toBeCloseTo(0.1 * height, 0)
    expect(Math.abs(zone.bottom - (frameBottom - y))).toBeLessThan(1)
  }
})

test("app shell: a heading above the top of the frame's content has no letters, and the rest keeps its figures", async ({
  page,
  browser,
  baseURL,
}) => {
  // The same app shell without the heading, in a context of its own, so
  // that its clock runs apart from this page's.
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height } })
  const plain = await context.newPage()
  await open(plain, 'app-shell')
  await open(page, 'app-shell', { query: { case: 'above' } })

  // The frame can never scroll to the heading, so it is not rendered, and
  // the text in the frame counts as on the page without it.
  const start = await inspect(page)
  expect(item(start, 'above')?.letters).toBe(0)
  expect(start.covered).toEqual([])
  expect(start.letters.total).toBe((await inspect(plain)).letters.total)

  // Idle, both read the text in the frame, and only that.
  await page.clock.runFor(minutes(3))
  await plain.clock.runFor(minutes(3))
  const [idle, alone] = [await inspect(page), await inspect(plain)]
  expect(idle.covered).toEqual([])
  expect(idle.zone).toEqual(alone.zone)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(idle.letters.total).toBe(alone.letters.total)
  // Within a rounding error, for the two pages settle at different moments.
  expect(idle.letters.credited).toBeCloseTo(alone.letters.credited, 6)
  expect(idle.metrics.readingTime).toBeCloseTo(alone.metrics.readingTime, 6)
  expect(idle.metrics.readingRatio).toBeCloseTo(alone.metrics.readingRatio, 6)
  expect(idle.metrics.scrollDepth).toBeCloseTo(alone.metrics.scrollDepth, 6)
  await context.close()
})

test('app shell: text scrolled up inside the frame still counts, for the frame can scroll back to it', async ({
  page,
}) => {
  await open(page, 'app-shell', { query: { case: 'above' } })
  const before = await inspect(page)
  expect(item(before, 'title')?.letters).toBeGreaterThan(0)

  // The visitor scrolls the frame far down, which the core does not follow,
  // and the window's size event measures the text again where the frame
  // shows it: the title and the paragraphs after it now lie above the
  // frame's top, and the window's.
  await page.evaluate(() => {
    document.getElementById('frame')?.scrollTo(0, 2000)
    window.dispatchEvent(new Event('resize'))
  })
  expect((await box(page, '#title'))[1]).toBeLessThan(0)
  const scrolled = await inspect(page)
  expect(scrolled.text.map(({ id, letters }) => [id, letters])).toEqual(
    before.text.map(({ id, letters }) => [id, letters]),
  )
  expect(item(scrolled, 'above')?.letters).toBe(0)
  expect(scrolled.covered).toEqual([])
})

/**
 * Adds `css` to the fixture as it is served, in a style element at the end
 * of its head, as a site's own styles would be. Call it before open().
 */
const withStyle = (page: Page, css: string) =>
  page.route(
    (url) => url.pathname.endsWith('.html'),
    async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace('</head>', `<style>${css}</style></head>`)
      await route.fulfill({ response, body })
    },
  )

// Neither <html> nor <body> is ever the page's frame (ADR-0016). Their
// overflow usually applies to the window, which a frame stands in for.
// overflow-x: hidden on either is common, to keep a page from scrolling
// sideways, and makes overflow-y compute to auto. Taken for the frame,
// <html> would end the zone at the bottom of the document's first screen.
for (const css of [
  'html { overflow-x: hidden }',
  'html { overflow-y: scroll }',
  'body { overflow-x: hidden }',
  'html, body { overflow-x: hidden }',
]) {
  test(`${css}: no frame, so the zone follows the window and text far down is read`, async ({
    page,
  }) => {
    await withStyle(page, css)
    await open(page, 'article')
    const top = readingZone[0] * height
    const bottom = readingZone[1] * height

    // At the top, the zone is the window's usual band, from the window's top
    // edge, which the page cannot scroll above.
    expect((await inspect(page)).zone).toEqual({ top: 0, bottom })

    // Two screens down, well past the first screen and short of the bottom,
    // the zone is the usual band, and the clock runs for the text in it.
    const y = 2 * height
    expect((await viewport(page)).maxScroll).toBeGreaterThan(y + 100)
    await scrollTo(page, y)
    const down = await inspect(page)
    expect(down.zone).toEqual({ top, bottom })
    expect(down.stoppedBy).toBeNull()

    // Five seconds of reading credit the letters of five seconds, all of
    // them in the zone.
    await page.clock.runFor(5000)
    expect(await creditedIn(page, [top, bottom])).toBeCloseTo((readingSpeed / 60) * 5, 0)
  })
}

test('a page that scrolls its text in <body>, with the window locked, has no frame', async ({
  page,
}) => {
  // <body> scrolls on its own while the window cannot. It is not the frame,
  // and its overflow clips nothing, so all the text counts, and the zone is
  // the whole window. The core follows only the window's scroll, so, as in
  // an app shell, only the text in the window at the latest measurement can
  // be credited.
  await withStyle(
    page,
    'html { height: 100%; overflow: hidden } body { height: 100%; overflow-y: auto }',
  )
  await open(page, 'article')
  const all = await lettersIn(page)
  const start = await inspect(page)
  expect(start.zone).toEqual({ top: 0, bottom: height })
  expect(start.letters.total).toBeCloseTo(all, -1)

  // Idle, the text in the window is credited, and the rest is not.
  await page.clock.runFor(minutes(3))
  const idle = await inspect(page)
  expect(idle.stoppedBy).toBe('zone-empty')
  expect(await creditedIn(page, [0, height])).toBeCloseTo(await lettersIn(page, [0, height]), 0)
  expect(idle.metrics.readingRatio).toBeLessThan(0.5)

  // Scrolled in <body>, which the core does not follow, the text that comes
  // into the window earns nothing until the next measurement.
  await page.evaluate(() => document.body.scrollTo(0, 1000))
  await page.clock.runFor(minutes(1))
  expect((await inspect(page)).letters.credited).toBeCloseTo(idle.letters.credited, 6)
})
