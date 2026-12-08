import { openAttacked } from './attack.js'
import { expect, type Page, test } from './test.js'

// A huge DOM (docs/security.md, *Core*, hostile page content to the main
// thread): the core's work grows with the number of text elements, their
// parts and the elements around them, which page content decides. It must
// stay bounded, so that no page can make the core block the main thread
// much longer than the page's own layout does.
//
// huge.html builds an article of ?n= paragraphs, each split into ?spans=
// parts and wrapped in ?depth= divs. Each test times the core's own work
// through its public API, with real time, not Playwright's fake clock:
//
// - its start, by reset(), which ends the page view and starts a new one:
//   finding the text and counting its letters, measuring its geometry, and
//   the first covered-text check. It is the core's largest piece of work,
//   which also runs at load and on every reset() of a single-page app;
// - a settle, by getMetrics(), the work behind every event, such as each
//   scroll sample, and the timer;
// - a re-measurement, by a resize event, which the core's listener handles
//   at once.
//
// The bounds, justified:
//
// - **In step with the page:** on four times the content, each piece of
//   work takes at most eight times as long. Work that grows with the content
//   takes four times as long, and work that grows with its square sixteen
//   times. Eight leaves room for noise, and still catches anything quadratic.
//   The two pages are timed in turns, seven times each, so that a machine
//   busy with other work slows both alike, and the fastest timing of each
//   piece of work counts: noise, such as another process or a garbage
//   collection, only ever adds time. A busy machine still slows the larger
//   page more, so these tests run after all the others, one at a time, in
//   a Playwright project of their own (playwright.config.ts). Beside the
//   other tests, on a Mac with 14 cores, the paragraphs' re-measurement
//   took 7.1 to 8.1 times as long, and failed the bound in 3 of 7 runs of
//   the whole suite. Run last, one at a time, it took 4.9 to 5.6 times as
//   long in 6 runs (#61). A bound of six failed now and then even on a
//   quiet machine.
// - **Next to the page's own work:** on the largest page, 10,000
//   paragraphs, about 3 million letters, the start and a re-measurement
//   each take at most six times as long as the browser takes to lay out
//   the page once, and a settle at most 2 ms. A layout is timed beside
//   them, so the bound holds on a slow machine as on a fast one. When these
//   were set, on a Mac, the start took about three layouts, a
//   re-measurement one and a half, and a settle 0.2 ms. A page that size is
//   already slow to lay out, which a site sees, and the core adds a few
//   layouts' worth to it once at load and none while the visitor reads.

/** Each piece of work, in ms. */
interface Work {
  readonly start: number
  readonly settle: number
  readonly resize: number
  /** The browser's own layout of the whole page, once. */
  readonly layout: number
}

/** Opens huge.html as `query` builds it, with all four files on it. */
async function open(
  page: Page,
  query: Record<string, string>,
  core: Record<string, string> = {},
): Promise<void> {
  const trouble = await openAttacked(page, {
    fixture: 'huge',
    query,
    clock: false,
    attributes: { core },
  })
  expect(trouble.errors).toEqual([])
}

/** Times the core's work, and the browser's layout, on the page once. */
const time = (page: Page): Promise<Work> =>
  page.evaluate(() => {
    const { measurer } = (
      window as unknown as {
        KntntEngagementMetrics: { measurer: { reset(): void; getMetrics(): void } }
      }
    ).KntntEngagementMetrics
    const timed = (run: () => void) => {
      const start = performance.now()
      run()
      return performance.now() - start
    }
    const main = document.querySelector('main') as HTMLElement
    return {
      start: timed(() => measurer.reset()),
      settle: timed(() => measurer.getMetrics()),
      resize: timed(() => window.dispatchEvent(new Event('resize'))),
      // A new width for the text lays out every line of it again.
      layout: timed(() => {
        main.style.maxWidth = main.style.maxWidth === '679px' ? '680px' : '679px'
        void document.body.offsetHeight
      }),
    }
  })

/** How many times each page is timed. */
const rounds = 7

/** The fastest timing of each piece of work over the rounds. */
function fastest(runs: Work[]): Work {
  const of = (key: keyof Work) => Math.min(...runs.map((run) => run[key]))
  return { start: of('start'), settle: of('settle'), resize: of('resize'), layout: of('layout') }
}

/** Times the core's work on each page in rounds, the pages in turns. */
async function timeInTurns(pages: Page[]): Promise<Work[]> {
  const runs: Work[][] = pages.map(() => [])
  for (let round = 0; round < rounds; round++) {
    for (const [index, page] of pages.entries()) runs[index]?.push(await time(page))
  }
  return runs.map(fastest)
}

/**
 * Puts the ratios of the larger page's work to the smaller's in the test's
 * annotations, so that a run shows how close they came to the bound.
 */
function annotate(one: Work, four: Work): void {
  const ratio = (key: keyof Work) => (four[key] / one[key]).toFixed(2)
  test.info().annotations.push({
    type: 'ratios',
    description: `start ${ratio('start')}, re-measurement ${ratio('resize')}`,
  })
}

/** The shapes of a huge page: many paragraphs, many parts, many elements around the text. */
const shapes: {
  readonly name: string
  readonly query: (scale: number) => Record<string, string>
}[] = [
  { name: 'paragraphs', query: (scale) => ({ n: String(2000 * scale) }) },
  { name: 'parts', query: (scale) => ({ n: String(500 * scale), spans: '40' }) },
  { name: 'elements around the text', query: (scale) => ({ n: String(500 * scale), depth: '50' }) },
]

for (const { name, query } of shapes) {
  test(`the core's work grows in step with the page: ${name}`, async ({ browser }) => {
    const context = await browser.newContext()
    const small = await context.newPage()
    const large = await context.newPage()
    await open(small, query(1))
    await open(large, query(4))
    const [one, four] = (await timeInTurns([small, large])) as [Work, Work]
    await context.close()
    annotate(one, four)
    expect(four.start / one.start).toBeLessThanOrEqual(8)
    expect(four.resize / one.resize).toBeLessThanOrEqual(8)
  })
}

test("on the largest page, the core costs a few of the page's own layouts", async ({ page }) => {
  await open(page, { n: '10000' })
  const [{ start, settle, resize, layout }] = (await timeInTurns([page])) as [Work]
  expect(start).toBeLessThanOrEqual(6 * layout)
  expect(resize).toBeLessThanOrEqual(6 * layout)
  expect(settle).toBeLessThanOrEqual(2)
})

// A-13: `exclude` was matched with closest() once for every text element and
// every part of one (excludedIn() in packages/core/src/text.ts), and each
// call matched it against every element from the part up to the document.
// A selector with :has() and a descendant inside it, such as
// `:has(.sponsored)`, was matched against the whole subtree of each, and the
// browser keeps no result from one closest() call to the next, so the
// start grew with the square of the page: on 4,000 paragraphs it held the
// main thread for 0.9 s on a Mac, against 0.03 s with the default, at load,
// at every rescan(), and with data-observe after every burst of changes.
// Validation checks only that the selector parses (isSelector() in
// packages/core/src/config.ts). The text selector, which is matched once
// with querySelectorAll(), grows in step with the page.
test('A-13: a slow exclude selector grows in step with the page', async ({ browser }) => {
  const context = await browser.newContext()
  const exclude = { 'data-exclude': ':has(.sponsored), table, nav, form' }
  const small = await context.newPage()
  const large = await context.newPage()
  await open(small, { n: '500' }, exclude)
  await open(large, { n: '2000' }, exclude)
  const [one, four] = (await timeInTurns([small, large])) as [Work, Work]
  await context.close()
  annotate(one, four)
  expect(four.start / one.start).toBeLessThanOrEqual(8)
})
