import { expect, type Page, test } from '@playwright/test'
import type { Report } from '../../packages/core/src/types.js'
import { type Ga4Event, ga4Events, loadedIds, stubGa4 } from './ga4.js'
import { addScripts, open, received, record, setVisibility } from './helpers.js'

// The GA4 add-on's script-tag file on a real page with the core's, and GA4
// stubbed in each way it can be installed (docs/api-contracts.md, *GA4
// add-on*; ADR-0010, ADR-0011).

const addOn = '/kntnt-engagement-metrics-gtag.min.js'

/** ADR-0010's regular expression for GA4's milestone names. */
const milestoneName = /^(read|scroll)_(\d+)(s|pct)$/

/** The word and unit of each metric's milestone names (ADR-0010). */
const parts = {
  readingTime: ['read', 's'],
  readingRatio: ['read', 'pct'],
  scrollDepth: ['scroll', 'pct'],
} as const

/** The reports the core emitted, as its receiver got them. */
const coreReports = async (page: Page): Promise<Report[]> =>
  (await received(page)).filter(({ via }) => via === 'receiver').map(({ report }) => report)

/**
 * Reads the article past the reporting threshold, then hides the page, so
 * that milestones and a summary are reported. Returns the core's reports.
 */
async function readAndHide(page: Page): Promise<Report[]> {
  await record(page)
  await page.clock.runFor(9_000)
  // Nothing is reported before 10 s of reading time (ADR-0008), so nothing is sent.
  expect(await ga4Events(page)).toEqual([])
  await page.clock.runFor(6_000)
  await setVisibility(page, 'hidden')
  return coreReports(page)
}

/** Checks that each report became its GA4 event of ADR-0010, in order. */
function expectEvents(events: Ga4Event[], reports: Report[]) {
  expect(reports.map(({ type }) => type)).toContain('summary')
  expect(events).toHaveLength(reports.length)
  reports.forEach((report, index) => {
    const { name, params } = events[index] as Ga4Event
    const { readingTime, readingRatio, scrollDepth } = report.metrics
    if (report.type === 'milestone') {
      const [word, unit] = parts[report.metric]
      expect(name.match(milestoneName)?.slice(1)).toEqual([word, String(report.value), unit])
    } else {
      expect(name).toBe('read_time')
      expect(params.read_seconds).toBe(report.addedReadingTime)
    }
    expect(params).toMatchObject({
      reading_time: Math.floor(readingTime),
      reading_ratio: Math.floor(readingRatio * 100),
      scroll_depth: Math.floor(scrollDepth * 100),
    })
  })
}

test('with a global gtag, each report is sent through it as its GA4 event', async ({ page }) => {
  await stubGa4(page, 'gtag')
  await addScripts(page, [{ src: addOn }])
  await open(page, 'article', { visibility: 'visible' })
  const reports = await readAndHide(page)

  const events = await ga4Events(page)
  expect(events[0]?.name).toBe('read_10s')
  expect(events.every(({ via }) => via === 'gtag')).toBe(true)
  expectEvents(events, reports)
  // Nothing on the page names a G- ID, so the events go to every ID set up
  // with an in-page config command.
  expect(events.filter(({ params }) => 'send_to' in params)).toEqual([])
})

test('with the data layer only, each report is pushed to it as a gtag command', async ({
  page,
}) => {
  await stubGa4(page, 'dataLayer')
  await addScripts(page, [{ src: addOn }])
  await open(page, 'article', { visibility: 'visible' })
  const reports = await readAndHide(page)

  const events = await ga4Events(page)
  expect(events.map(({ via, command }) => `${via} ${command}`)).toEqual(
    reports.map(() => 'dataLayer true'),
  )
  expectEvents(events, reports)
})

test("with Tag Manager's globals, send_to holds exactly the G- IDs on the page", async ({
  page,
}) => {
  await stubGa4(page, 'tagManager')
  await addScripts(page, [{ src: addOn }])
  await open(page, 'article', { visibility: 'visible' })
  const reports = await readAndHide(page)

  const events = await ga4Events(page)
  expectEvents(events, reports)
  for (const { params } of events) {
    expect([...(params.send_to as string[])].sort()).toEqual(loadedIds)
  }
})

test('with data-measurement-id, send_to holds the configured IDs that the page has loaded', async ({
  page,
}) => {
  await stubGa4(page, 'tagManager')
  await addScripts(page, [{ src: addOn, 'data-measurement-id': 'G-CCC333 G-BBB222' }])
  await open(page, 'article', { visibility: 'visible' })
  const reports = await readAndHide(page)

  const events = await ga4Events(page)
  expectEvents(events, reports)
  for (const { params } of events) {
    expect(params.send_to).toEqual(['G-BBB222'])
  }
})

test('with data-measurement-id that the page has not loaded, the reports wait until it is', async ({
  page,
}) => {
  await stubGa4(page, 'tagManager')
  await addScripts(page, [{ src: addOn, 'data-measurement-id': 'G-CCC333' }])
  await open(page, 'article', { visibility: 'visible' })
  const reports = await readAndHide(page)
  // An event sent to an ID that is not loaded would make Google's tag load
  // GA for it, past a site that holds GA back until consent.
  expect(await ga4Events(page)).toEqual([])

  // The page loads the ID, as a site may once the visitor has consented,
  // and the reports that waited go when the page is hidden again.
  await page.evaluate(() => {
    const manager = (window as unknown as { google_tag_manager: Record<string, unknown> })
      .google_tag_manager
    manager['G-CCC333'] = {}
  })
  await setVisibility(page, 'visible')
  await setVisibility(page, 'hidden')
  const events = await ga4Events(page)
  expectEvents(events, reports)
  for (const { params } of events) {
    expect(params.send_to).toEqual(['G-CCC333'])
  }
})
