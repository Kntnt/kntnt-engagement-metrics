import { expect, type Page, test } from '@playwright/test'
import {
  inspect,
  lettersIn,
  metrics,
  open,
  readingSpeed,
  received,
  record,
  reports,
  seconds,
  viewport,
} from './helpers.js'

// The core's script-tag file on a real page: its data- attributes, its
// branded namespace and its behaviour in an older browser (ADR-0005,
// ADR-0012, docs/api-contracts.md).

const minutes = (n: number) => n * 60_000

/** The page's window, with the namespace and what a test keeps in it. */
interface Global {
  KntntEngagementMetrics: { measurer: { isRunning: boolean; start(): void } }
  first?: unknown
}

/** Whether the namespace's measurer is running. */
const running = (page: Page) =>
  page.evaluate(() => (window as unknown as Global).KntntEngagementMetrics.measurer.isRunning)

/** Console warnings and errors, and uncaught errors, from here on. */
function problems(page: Page): string[] {
  const found: string[] = []
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) found.push(message.text())
  })
  page.on('pageerror', (error) => found.push(error.message))
  return found
}

test.describe('data attributes', () => {
  test('data-reading-speed sets the letters credited per minute', async ({ page }) => {
    await open(page, 'article', { attributes: { 'data-reading-speed': '550' } })
    await page.clock.runFor(6_000)
    // Six seconds of fake time, plus the real moments between the steps.
    const { letters } = await inspect(page)
    expect(letters.credited).toBeGreaterThanOrEqual((6 * 550) / 60)
    expect(letters.credited).toBeLessThan((6.5 * 550) / 60)
  })

  test('data-reading-zone sets the band of the window that earns reading time', async ({
    page,
  }) => {
    await open(page, 'article', { attributes: { 'data-reading-zone': '0.25 0.75' } })
    const { height } = await viewport(page)
    // At the top of the page the zone reaches the window's top edge.
    const zone: [number, number] = [0, height * 0.75]
    expect((await inspect(page)).zone).toEqual({ top: zone[0], bottom: zone[1] })

    await page.clock.runFor(minutes(10))
    const cap = seconds(await lettersIn(page, zone))
    const { readingTime } = await metrics(page)
    expect(readingTime).toBeLessThanOrEqual(cap + 1e-6)
    expect(readingTime).toBeGreaterThan(cap * 0.99)
  })

  test('data-scroll-depth-milestones sets the scroll depth milestones', async ({ page }) => {
    await open(page, 'article', {
      attributes: { 'data-scroll-depth-milestones': '100 90 80 70 60 50 40 30 20 10' },
    })
    expect((await inspect(page)).config.scrollDepthMilestones).toEqual([
      10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
    ])

    // At the reporting threshold, the tenths already reached are emitted.
    await record(page)
    await page.clock.runFor(10_500)
    const [first] = await received(page)
    const depth = (first?.report.metrics.scrollDepth ?? 0) * 100
    const tenths = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100].filter((value) => value <= depth)
    expect(tenths.length).toBeGreaterThan(1)
    expect((await reports(page)).filter((report) => report.startsWith('scrollDepth'))).toEqual(
      tenths.map((value) => `scrollDepth ${value}`),
    )
  })

  test('data-start="manual" creates the measurer without starting it', async ({ page }) => {
    await open(page, 'article', { attributes: { 'data-start': 'manual' } })
    expect(await running(page)).toBe(false)
    await page.clock.runFor(minutes(1))
    expect((await metrics(page)).readingTime).toBe(0)

    // The site starts it when it is ready, e.g. after its own consent check.
    await page.evaluate(() => (window as unknown as Global).KntntEngagementMetrics.measurer.start())
    await page.clock.runFor(5_000)
    expect(await running(page)).toBe(true)
    expect((await metrics(page)).readingTime).toBeGreaterThanOrEqual(5)
  })
})

test.describe('the namespace', () => {
  test('an element with id="KntntEngagementMetrics" does not stop the library', async ({
    page,
  }) => {
    await page.route('**/article.html', async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        '<body>',
        '<body><div id="KntntEngagementMetrics"></div>',
      )
      await route.fulfill({ response, body })
    })
    await open(page, 'article')
    expect(await page.locator('#KntntEngagementMetrics').count()).toBe(1)
    await page.clock.runFor(5_000)
    expect((await metrics(page)).readingTime).toBeGreaterThanOrEqual(5)
  })

  test('a second copy warns and does nothing', async ({ page }) => {
    await open(page, 'article')
    const found = problems(page)
    await page.evaluate(() => {
      const global = window as unknown as Global
      global.first = global.KntntEngagementMetrics.measurer
    })
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const script = document.createElement('script')
          script.src = '/kntnt-engagement-metrics.min.js?copy'
          script.dataset.readingSpeed = '500'
          script.onload = resolve
          script.onerror = reject
          document.head.append(script)
        }),
    )
    const same = await page.evaluate(() => {
      const global = window as unknown as Global
      return global.KntntEngagementMetrics.measurer === global.first
    })
    expect(same).toBe(true)
    expect(await running(page)).toBe(true)
    expect((await inspect(page)).config.readingSpeed).toBe(readingSpeed)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('already loaded')
  })

  test('no global is added besides KntntEngagementMetrics', async ({ page }) => {
    const before = Symbol.for('globals before the library')
    await page.addInitScript((key) => {
      const own = [...Object.getOwnPropertyNames(window), ...Object.getOwnPropertySymbols(window)]
      Object.defineProperty(window, Symbol.for(key), { value: own })
    }, before.description ?? '')
    await page.goto('/article.html')
    const added = await page.evaluate((key) => {
      const own = (window as unknown as Record<symbol, (string | symbol)[]>)[Symbol.for(key)] ?? []
      const now = [...Object.getOwnPropertyNames(window), ...Object.getOwnPropertySymbols(window)]
      return now.filter((name) => !own.includes(name)).map(String)
    }, before.description ?? '')
    expect(added).toEqual(['KntntEngagementMetrics', `Symbol(${before.description})`])
  })
})

for (const api of ['Intl.Segmenter', 'ResizeObserver']) {
  test(`without ${api}, nothing happens and no error is raised`, async ({ page }) => {
    const found = problems(page)
    await page.addInitScript((name) => {
      if (name === 'Intl.Segmenter') delete (Intl as { Segmenter?: unknown }).Segmenter
      else delete (window as { ResizeObserver?: unknown }).ResizeObserver
    }, api)
    const loaded = page.waitForResponse('**/kntnt-engagement-metrics.min.js')
    await open(page, 'article')
    expect((await loaded).ok()).toBe(true)
    await page.clock.runFor(minutes(1))
    const namespace = await page.evaluate(
      () => typeof (window as { KntntEngagementMetrics?: unknown }).KntntEngagementMetrics,
    )
    expect(namespace).toBe('undefined')
    expect(found).toEqual([])
  })
}
