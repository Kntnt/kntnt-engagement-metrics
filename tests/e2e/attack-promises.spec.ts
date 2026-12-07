import { expect, type Page, test } from '@playwright/test'
import { expectAllWorking, files, openAttacked } from './attack.js'

// What the library promises the host page (docs/architecture.md, design
// principle 3; docs/security.md, *What is protected*): it makes no network
// requests and stores nothing. With all four script-tag files on the page,
// a visitor reads, scrolls, opens the overlay, and leaves for another page
// of the site, which loads the core too.
//
// The third promise, no globals beyond the namespace, has tests already:
// iife.spec.ts ("no global is added besides KntntEngagementMetrics") for
// the core alone, and together.spec.ts for all four files in every order,
// where each add-on and the overlay may add only its own symbol.

/** The window as the journey uses it. */
interface Global {
  KntntEngagementMetrics: { measurer: { reset(): void; rescan(): void } }
}

/**
 * A visit that makes the library do all it does: it reads past the
 * reporting threshold, so that every add-on sends, scrolls to the end,
 * opens and closes the overlay, starts a new page view and finds the text
 * again, and leaves for another page, which emits a summary on the way.
 */
async function visit(page: Page): Promise<void> {
  await expectAllWorking(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.clock.runFor(5_000)
  await page.keyboard.press('Control+Shift+KeyD')
  await page.keyboard.press('Control+Shift+KeyD')
  await page.evaluate(() => {
    const { measurer } = (window as unknown as Global).KntntEngagementMetrics
    measurer.rescan()
    measurer.reset()
  })
  await page.clock.runFor(12_000)
  await page.goto('/short.html')
  await page.clock.runFor(12_000)
}

test('the library makes no network request', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    // The pages themselves, and the four files that a site's script tags load.
    const own =
      request.resourceType() === 'document' || (Object.values(files) as string[]).includes(pathname)
    if (!own) requests.push(`${request.resourceType()} ${request.url()}`)
  })
  await openAttacked(page)
  await visit(page)
  expect(requests).toEqual([])
})

test('the library stores nothing', async ({ page }) => {
  await openAttacked(page)
  await visit(page)
  expect(await page.context().cookies()).toEqual([])
  const stored = await page.evaluate(async () => ({
    cookie: document.cookie,
    localStorage: localStorage.length,
    sessionStorage: sessionStorage.length,
    indexedDB: (await indexedDB.databases()).map(({ name }) => name),
    caches: await caches.keys(),
  }))
  expect(stored).toEqual({
    cookie: '',
    localStorage: 0,
    sessionStorage: 0,
    indexedDB: [],
    caches: [],
  })
})
