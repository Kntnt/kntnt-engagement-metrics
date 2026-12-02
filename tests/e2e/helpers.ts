import type { Page } from '@playwright/test'

/**
 * The share of the tracked content's vertical extent (from the top of the
 * first element matching `selector` to the bottom of the last) that is inside
 * the viewport now, computed from the page's own layout.
 */
export async function shareOfContentInViewport(page: Page, selector: string): Promise<number> {
  return page.evaluate((sel) => {
    const elements = [...document.querySelectorAll(sel)]
    const first = elements[0]?.getBoundingClientRect()
    const last = elements.at(-1)?.getBoundingClientRect()
    if (!first || !last) return Number.NaN
    const visible = Math.max(0, Math.min(last.bottom, window.innerHeight) - Math.max(first.top, 0))
    return visible / (last.bottom - first.top)
  }, selector)
}

export interface EngagementMetrics {
  readingTime: number
  contentTime: number
  readingLength: number
  contentLength: number
  scanningDepth: number
  contentDepth: number
  readingRatio: number
  scanningRatio: number
  isActive: boolean
}

/** Retrieve the current metrics snapshot from the page. */
export async function getMetrics(page: Page): Promise<EngagementMetrics> {
  return page.evaluate(() => {
    const ns = (window as unknown as Record<string, unknown>).KntntEngagementMetrics as {
      measurer: { getMetrics(): EngagementMetrics }
    }
    return ns.measurer.getMetrics()
  })
}

/** Smoothly scroll to a target Y position over a given duration. */
export async function smoothScrollTo(
  page: Page,
  targetY: number,
  durationMs: number,
): Promise<void> {
  const steps = Math.ceil(durationMs / 50)
  const startY = await page.evaluate(() => window.scrollY)
  for (let i = 1; i <= steps; i++) {
    const y = startY + (targetY - startY) * (i / steps)
    await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y)
    await page.waitForTimeout(50)
  }
}
