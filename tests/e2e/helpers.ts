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
