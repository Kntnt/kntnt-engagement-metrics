import { expect, type Page, test } from '@playwright/test'
import {
  box,
  countHitTests,
  creditedIn,
  hitTests,
  inspect,
  lettersIn,
  open,
  record,
  reports,
  scrollTo,
  viewport,
} from './helpers.js'

// The hit test skips text with pointer-events: none, or under visibility:
// hidden, and finds what lies under it. For such text that is an element
// around it, and then nothing that can be hit lies over the text, so the
// covered-text check takes the text to be visible (ADR-0003, #39).
// pointer-events.html holds a title, a lead and #after of 80 letters each,
// and #case of 160. It fits in the window, so its zone is the whole window
// and all its text is credited within a minute.

const minutes = (n: number) => n * 60_000

// The check samples one point in every 20 px of text, so the edge of a
// covered strip can lie up to 10 px from the edge of what covers it.
const sampling = 10

/** The default reading ratio milestones, from docs/api-contracts.md. */
const ratioMilestones = [25, 50, 75, 90].map((value) => `readingRatio ${value}`)

/** The text elements of pointer-events.html, in document order, and their letters. */
const letters = { title: 80, lead: 80, case: 160, after: 80 }

/** Opens pointer-events.html with the case `name`. */
const openCase = (page: Page, name: string, config = {}) =>
  open(page, 'pointer-events', { config, query: { case: name } })

/** Every text element has its letters and is credited in full, and the reading ratio is 1. */
async function expectAllRead(page: Page) {
  const inspection = await inspect(page)
  expect(inspection.covered).toEqual([])
  expect(inspection.text.map(({ id, letters }) => [id, letters])).toEqual(Object.entries(letters))
  for (const { id, credited } of inspection.text) expect([id, credited]).toEqual([id, [[0, 1]]])
  expect(inspection.metrics.readingRatio).toBe(1)
  expect(inspection.stoppedBy).toBe('zone-empty')
}

const skipped = [
  { name: 'text', how: 'pointer-events: none on the paragraph' },
  { name: 'article', how: 'pointer-events: none on the article' },
]

for (const { name, how } of skipped) {
  test(`${how}: the text is credited, and an idle page stops checking`, async ({ page }) => {
    await openCase(page, name)
    await record(page)

    await page.clock.runFor(minutes(1))
    await expectAllRead(page)
    expect((await reports(page)).filter((report) => report.startsWith('readingRatio'))).toEqual(
      ratioMilestones,
    )

    // With all the text credited, nothing is left to check.
    await countHitTests(page)
    await page.clock.runFor(minutes(2))
    expect(await hitTests(page)).toBe(0)
  })
}

test('visibility: hidden on the paragraph: it is not covered, and it is credited', async ({
  page,
}) => {
  await openCase(page, 'hidden')
  await page.clock.runFor(minutes(1))
  await expectAllRead(page)
})

test('pointer-events: none on a paragraph under a fixed header: only the text under the header is covered', async ({
  page,
}) => {
  // The zone is the whole window, so that it reaches under the header, as
  // in covered.spec.ts. The page is scrolled so that the header lies over
  // the top 40 px of the paragraph with pointer-events: none.
  await openCase(page, 'header', { readingZone: [0, 1] })
  const [, headerBottom] = await box(page, '.site-header')
  const [caseTop] = await box(page, '#case')
  await scrollTo(page, caseTop - headerBottom + 40)
  const [top, bottom] = await box(page, '#case')
  expect(top).toBeCloseTo(headerBottom - 40, 0)
  const under: [number, number] = [0, headerBottom - sampling]
  expect(await lettersIn(page, [top, headerBottom - sampling])).toBeGreaterThan(0)

  await page.clock.runFor(minutes(10))
  const header = await inspect(page)
  expect(header.stoppedBy).toBe('zone-empty')
  expect(header.covered.length).toBeGreaterThan(0)
  for (const [start, end] of header.covered) {
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeLessThanOrEqual(headerBottom + sampling)
  }
  // The strip under the header reaches into the paragraph, and nothing
  // under the header is credited.
  expect(header.covered.some(([start, end]) => start < headerBottom && end > top)).toBe(true)
  expect(await creditedIn(page, under)).toBe(0)
  // The rest of the paragraph, below the header, is credited.
  const below: [number, number] = [headerBottom + sampling, bottom]
  expect(await creditedIn(page, below)).toBeGreaterThan((await lettersIn(page, below)) * 0.999)

  // The header goes away. The next periodic check finds the text uncovered,
  // and the rest of the paragraph is credited.
  await page.$eval('.site-header', (node) => {
    ;(node as HTMLElement).style.display = 'none'
  })
  await page.clock.runFor(minutes(1))
  const gone = await inspect(page)
  expect(gone.covered).toEqual([])
  const { height } = await viewport(page)
  const paragraph: [number, number] = [Math.max(top, 0), Math.min(bottom, height)]
  expect(await creditedIn(page, paragraph)).toBeGreaterThan(
    (await lettersIn(page, paragraph)) * 0.999,
  )
})
