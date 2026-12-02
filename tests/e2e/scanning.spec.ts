import { expect, type Page, test } from '@playwright/test'
import { shareOfContentInViewport } from './helpers.js'

// The window size the issue's measurements used
test.use({ viewport: { width: 1280, height: 800 } })

type TestWindow = Window & {
  _paq: unknown[][]
  gtagCalls: unknown[][]
  KntntEngagementMetrics: {
    measurer: { isActive: boolean; getMetrics(): { scanningRatio: number; readingRatio: number } }
  }
}

async function metrics(page: Page) {
  return page.evaluate(() => (window as TestWindow).KntntEngagementMetrics.measurer.getMetrics())
}

/** The scanning events each tracker stub has received, as percentages. */
async function scanningEvents(page: Page): Promise<{ matomo: unknown[]; gtag: unknown[] }> {
  return page.evaluate(() => {
    const w = window as TestWindow
    return {
      matomo: w._paq.filter((e) => e[2] === 'Scanning').map((e) => e[3]),
      gtag: w.gtagCalls
        .filter((c) => c[1] === 'engagement_scanning')
        .map((c) => (c[2] as { percentage: number }).percentage),
    }
  })
}

/** Scroll to the bottom in steps shorter than the viewport, as a visitor does. */
async function scrollToEnd(page: Page): Promise<void> {
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  for (let y = 200; y < end + 200; y += 200) {
    await page.evaluate((top) => window.scrollTo(0, top), Math.min(y, end))
    await page.waitForTimeout(30)
  }
}

test.describe('Scanning ratio', () => {
  test('without scrolling it is the share of the content in view, and no scanning event is sent', async ({
    page,
  }) => {
    await page.goto('/article?paragraphs=8')
    await page.waitForTimeout(1000)

    const expected = await shareOfContentInViewport(page, 'article p')
    expect(expected).toBeLessThan(0.5) // the article is taller than the window
    expect(Math.abs((await metrics(page)).scanningRatio - expected)).toBeLessThan(0.02)
    expect(await scanningEvents(page)).toEqual({ matomo: [], gtag: [] })
  })

  test('scrolling to the end gives 1 and sends the scanning events', async ({ page }) => {
    await page.goto('/article?paragraphs=8')
    await page.waitForTimeout(500)

    await scrollToEnd(page)
    await page.waitForFunction(
      () => (window as TestWindow)._paq.filter((e) => e[2] === 'Scanning').length === 4,
    )

    expect((await metrics(page)).scanningRatio).toBe(1)
    expect(await scanningEvents(page)).toEqual({
      matomo: ['25%', '50%', '75%', '100%'],
      gtag: [25, 50, 75, 100],
    })
  })

  test('content that fits in the viewport gives 1, and the measurer stops once it is read', async ({
    page,
  }) => {
    // One paragraph read at 60 000 chars/min takes 0.6 s
    await page.goto('/article?paragraphs=1&readingSpeed=60000')
    await page.waitForFunction(
      () => (window as TestWindow).KntntEngagementMetrics.measurer.isActive === false,
      null,
      { timeout: 10_000 },
    )

    const m = await metrics(page)
    expect(m.scanningRatio).toBe(1)
    expect(m.readingRatio).toBeCloseTo(1)
  })
})
