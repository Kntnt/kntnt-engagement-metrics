import type { Report } from '../../packages/core/src/types.js'
import {
  lettersIn,
  metrics,
  name,
  open,
  readingZone,
  received,
  record,
  reports,
  scrollTo,
  setVisibility,
  viewport,
} from './helpers.js'
import { expect, test } from './test.js'

/** The default milestones, from docs/api-contracts.md. */
const ratioMilestones = [25, 50, 75, 90]
const depthMilestones = [25, 50, 75, 100]

test('threshold: nothing before 10 s of reading time, then read 10s and the depth reached', async ({
  page,
}) => {
  await open(page, 'article')
  await record(page)
  // Halfway down, so that some scroll depth milestones are reached at once.
  const { maxScroll } = await viewport(page)
  await scrollTo(page, maxScroll / 2)

  await page.clock.runFor(9_000)
  expect(await received(page)).toEqual([])

  // The timer wakes at the threshold: nothing here asks the measurer.
  await page.clock.runFor(1_500)
  const log = await received(page)
  const [first] = log
  expect(first?.report.type).toBe('milestone')
  const { readingTime, readingRatio, scrollDepth } = first?.report.metrics ?? {}
  expect(readingTime).toBeGreaterThanOrEqual(10)
  expect(readingTime).toBeLessThan(10.5)
  const depth = depthMilestones.filter((value) => value <= (scrollDepth ?? 0) * 100)
  expect(depth.length).toBeGreaterThan(0)
  expect(await reports(page)).toEqual([
    'readingTime 10',
    ...ratioMilestones
      .filter((value) => value <= (readingRatio ?? 0) * 100)
      .map((value) => `readingRatio ${value}`),
    ...depth.map((value) => `scrollDepth ${value}`),
  ])
})

test('receivers are called before the DOM events, report by report', async ({ page }) => {
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  await page.clock.runFor(12_000)
  await setVisibility(page, 'hidden')

  const log = await received(page)
  expect(log.length).toBeGreaterThanOrEqual(4)
  log.forEach(({ via, report }, index) => {
    // Receiver, event, receiver, event: each report reaches the receivers
    // and then the DOM, before the next report is emitted.
    expect(via).toBe(index % 2 ? 'event' : 'receiver')
    if (index % 2) expect(report).toEqual(log[index - 1]?.report as Report)
  })
  expect(log.at(-1)?.report.type).toBe('summary')
})

test('tab switch: a summary on each hide, adding up to the whole seconds read', async ({
  page,
}) => {
  await open(page, 'article', { visibility: 'visible' })
  await record(page)

  for (const seconds of [12, 5, 3.5]) {
    await page.clock.runFor(seconds * 1000)
    await setVisibility(page, 'hidden')
    // Hidden time earns nothing.
    await page.clock.runFor(60_000)
    await setVisibility(page, 'visible')
  }
  await setVisibility(page, 'hidden')

  const summaries = (await received(page))
    .filter(({ via, report }) => via === 'receiver' && report.type === 'summary')
    .map(({ report }) => (report.type === 'summary' ? report.addedReadingTime : 0))
  // The last hide follows a show without reading, so it adds no whole second.
  expect(summaries).toHaveLength(3)
  expect(summaries[0]).toBeGreaterThanOrEqual(12)
  const { readingTime } = await metrics(page)
  expect(readingTime).toBeGreaterThanOrEqual(20.5)
  expect(readingTime).toBeLessThan(21.5)
  expect(summaries.reduce((sum, seconds) => sum + seconds, 0)).toBe(Math.floor(readingTime))
})

test('pagehide without an earlier hide emits exactly one summary', async ({ page }) => {
  await open(page, 'article')
  // Each summary is kept with the page's visibility when it was emitted, in
  // the origin's localStorage, which the next page reads. Playwright
  // delivers neither an exposed function's calls nor console messages from
  // a page that is being left.
  await page.evaluate(() => {
    const global = window as unknown as {
      KntntEngagementMetrics: { measurer: { subscribe(receiver: (report: Report) => void): void } }
    }
    global.KntntEngagementMetrics.measurer.subscribe((report) => {
      if (report.type !== 'summary') return
      const kept = JSON.parse(localStorage.getItem('summaries') ?? '[]')
      kept.push({ report, visibility: document.visibilityState })
      localStorage.setItem('summaries', JSON.stringify(kept))
    })
  })
  await page.clock.runFor(12_000)

  // Leaving the page fires pagehide, while the page is still visible, and
  // only then hides it.
  await page.goto('/short.html')
  const summaries = async (): Promise<{ report: Report; visibility: string }[]> =>
    JSON.parse((await page.evaluate(() => localStorage.getItem('summaries'))) ?? '[]')
  await expect.poll(async () => (await summaries()).length).toBe(1)
  // Give a second summary every chance to arrive.
  await page.waitForTimeout(500)
  expect((await summaries()).map(({ report }) => name(report))).toEqual([
    expect.stringMatching(/^summary 1[23]$/),
  ])
  expect((await summaries())[0]?.visibility).toBe('visible')
})

test('abandoned tab: no reading ratio milestone beyond what one zone holds', async ({ page }) => {
  await open(page, 'article')
  await record(page)
  const { height } = await viewport(page)
  const zone: [number, number] = [0, height * readingZone[1]]
  const share = (await lettersIn(page, zone)) / (await lettersIn(page))

  await page.clock.runFor(10 * 60_000)

  const ratios = (await reports(page))
    .filter((report) => report.startsWith('readingRatio'))
    .map((report) => Number(report.split(' ')[1]))
  // The first zone holds over a quarter of the article's letters.
  expect(ratios.length).toBeGreaterThan(0)
  expect(ratios.every((value) => value <= share * 100)).toBe(true)
  expect(await reports(page)).toContain('readingTime 30')
})
