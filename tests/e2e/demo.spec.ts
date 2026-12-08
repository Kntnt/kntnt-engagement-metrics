import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, type Page, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// demo.html, opened as the README says: built, then opened as a file. The
// Pages workflow serves it with the files at the same relative paths.

/** The demo in this checkout, as a file:// address. */
const demo = pathToFileURL(join(process.cwd(), 'demo.html')).href

const minutes = (n: number) => n * 60_000

interface Global {
  KntntEngagementMetrics: { measurer: { isRunning: boolean; inspect(): Inspection } }
}

/** What the overlay shows in inspect mode: its zone band, and the HUD's rows and reports. */
const overlay = (page: Page) =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    return {
      zone: root?.querySelectorAll('.zone').length ?? 0,
      rows: [...(root?.querySelectorAll('dt') ?? [])].map((term) => term.textContent),
      reports: [...(root?.querySelectorAll('li') ?? [])].map((item) => item.textContent),
    }
  }, shadowRoots)

/**
 * Records every warning, error and failed request on the page, and every
 * request to another site, which it blocks: the demo of a library that
 * sends nothing itself loads nothing from other sites. Call it before goto.
 */
async function watch(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`))
  const elsewhere: string[] = []
  await page.route(/^https?:/, (route) => {
    elsewhere.push(route.request().url())
    return route.abort()
  })
  return { problems, elsewhere }
}

test('the demo loads without errors and shows the overlay in inspect mode', async ({ page }) => {
  const { problems, elsewhere } = await watch(page)
  await recordShadowRoots(page)
  await page.clock.install()
  await page.goto(demo)
  await page.clock.runFor(15_000)

  const state = await page.evaluate(() => {
    const { measurer } = (window as unknown as Global).KntntEngagementMetrics
    const { text, metrics } = measurer.inspect()
    return { running: measurer.isRunning, text: text.length, metrics }
  })
  expect(state.running).toBe(true)
  expect(state.text).toBeGreaterThan(20)
  expect(state.metrics.readingTime).toBeGreaterThan(10)
  const shown = await overlay(page)
  expect(shown.zone).toBe(1)
  expect(shown.rows).toContain('Reading time')
  expect(shown.reports).toContain('Reading time 10 s')
  expect(elsewhere).toEqual([])
  expect(problems).toEqual([])
})

/** The first answer in the demo's section of questions, as the measurer sees its item. */
const firstAnswer = (page: Page) =>
  page.evaluate(() => {
    const { measurer } = (window as unknown as Global).KntntEngagementMetrics
    const node = document.querySelector('details')?.closest('li')
    const inspection = measurer.inspect()
    const item = inspection.text.find((text) => text.node === node)
    return {
      stoppedBy: inspection.stoppedBy,
      readingTime: inspection.metrics.readingTime,
      readingRatio: inspection.metrics.readingRatio,
      credited: inspection.letters.credited,
      letters: item?.letters,
      itemCredited: item?.credited.map(([start, end]) => [start, end]),
    }
  })

test('an answer in the demo earns nothing until opened, lowers the reading ratio when it opens, and keeps its credit when closed', async ({
  page,
}) => {
  const { problems, elsewhere } = await watch(page)
  await page.clock.install()
  await page.goto(demo)
  const summary = page.locator('details summary').first()
  const letters = (text: string | null) => text?.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  const question = letters(await summary.textContent())
  const all = letters(await page.locator('details').first().textContent())
  expect(all).toBeGreaterThan(question)

  // The first question near the top of the reading zone, credited with its
  // answer closed. One zone of the demo takes about a minute to credit, and
  // the overlay redraws every 250 ms, so the clock runs no longer than
  // needed.
  await page.evaluate(() => {
    const top = document.querySelector('details')?.getBoundingClientRect().top ?? 0
    window.scrollTo(0, window.scrollY + top - window.innerHeight * 0.2)
  })
  await page.clock.runFor(minutes(2))
  const closed = await firstAnswer(page)
  expect(closed).toMatchObject({
    stoppedBy: 'zone-empty',
    letters: question,
    itemCredited: [[0, 1]],
  })

  // Opened, the answer starts uncredited below its question, and the
  // reading ratio falls, because the text has grown by letters not yet
  // credited. It rises again as the answer is credited. The clock is
  // paused, so that nothing is credited while the test looks. It is paused
  // a second ahead, because the page's time runs on while the test reads
  // it, and the clock cannot be paused in the past. Nothing is left to
  // credit, so that second credits nothing.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await summary.click()
  await expect.poll(async () => (await firstAnswer(page)).letters).toBe(all)
  const opened = await firstAnswer(page)
  const [[start, end] = []] = opened.itemCredited ?? []
  expect(start).toBe(0)
  expect(end).toBeLessThan(0.9)
  expect(opened.readingRatio).toBeLessThan(closed.readingRatio)
  await page.clock.runFor(minutes(1))
  const credited = await firstAnswer(page)
  expect(credited).toMatchObject({ stoppedBy: 'zone-empty', itemCredited: [[0, 1]] })
  expect(credited.readingRatio).toBeGreaterThan(opened.readingRatio)

  // Closed and opened again, it is still credited, and the clock does not start.
  await summary.click()
  await expect.poll(async () => (await firstAnswer(page)).letters).toBe(question)
  // Opened within 200 ms of the measurement that found it closed, at the
  // same instant of the paused clock, it is measured 200 ms after that one.
  await summary.click()
  await page.clock.runFor(200)
  await expect.poll(async () => (await firstAnswer(page)).letters).toBe(all)
  await page.clock.runFor(30_000)
  const reopened = await firstAnswer(page)
  expect(reopened).toMatchObject({ stoppedBy: 'zone-empty', itemCredited: [[0, 1]] })
  expect(reopened.credited).toBeCloseTo(credited.credited, 6)
  expect(reopened.readingTime).toBeCloseTo(credited.readingTime, 6)

  expect(elsewhere).toEqual([])
  expect(problems).toEqual([])
})
