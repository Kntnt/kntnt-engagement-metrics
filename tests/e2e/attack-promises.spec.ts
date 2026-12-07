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

/** The window as browse() uses it. */
interface Global {
  KntntEngagementMetrics: { measurer: { reset(): void; rescan(): void } }
}

/**
 * Browses two pages of the site, as a visitor does, so that the library
 * does all it does. On the first page load, it reads past the reporting
 * threshold, so that every add-on sends, scrolls to the end, opens and
 * closes the overlay, finds the text again and starts a new page view.
 * Then it loads another page, and the first page view emits a summary as
 * it leaves.
 */
async function browse(page: Page): Promise<void> {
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
  await browse(page)
  expect(requests).toEqual([])
})

test('the library stores nothing', async ({ page }) => {
  await openAttacked(page)
  await browse(page)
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
