import { expect, type Page, test } from '@playwright/test'
import { ga4Events, stubGa4 } from './ga4.js'

// All four script-tag files on one page, in each order: none raises an error or
// a warning, none adds a global beyond its own, and the add-ons get the
// core's reports (docs/testing-strategy.md; ADR-0012).

interface File {
  readonly src: string
  /** The globals the file adds to window: the core's namespace, or an add-on's guard. */
  readonly globals: string[]
  /** Shows that the file did its work on the page. */
  readonly worked: (page: Page) => Promise<void>
}

/** The Matomo commands that the stub below has run. */
const matomoCommands = (page: Page) =>
  page.evaluate(() => (window as unknown as { matomoCommands: unknown[][] }).matomoCommands)

/** The script-tag files. */
const files: Record<string, File> = {
  core: {
    src: '/kntnt-engagement-metrics.min.js',
    globals: ['KntntEngagementMetrics'],
    worked: async (page) => {
      const running = await page.evaluate(
        () =>
          (window as unknown as { KntntEngagementMetrics: { measurer: { isRunning: boolean } } })
            .KntntEngagementMetrics.measurer.isRunning,
      )
      expect(running).toBe(true)
    },
  },
  matomo: {
    src: '/kntnt-engagement-metrics-matomo.min.js',
    globals: ['Symbol(kntnt-engagement-metrics-matomo)'],
    worked: async (page) => {
      expect(await matomoCommands(page)).toContainEqual([
        'trackEvent',
        'Reading',
        'read 10s',
        await page.title(),
      ])
    },
  },
  gtag: {
    src: '/kntnt-engagement-metrics-gtag.min.js',
    globals: ['Symbol(kntnt-engagement-metrics-gtag)'],
    worked: async (page) => {
      expect((await ga4Events(page)).map(({ name }) => name)).toContain('read_10s')
    },
  },
  overlay: {
    src: '/kntnt-engagement-metrics-overlay.min.js',
    globals: ['Symbol(kntnt-engagement-metrics-overlay)'],
    worked: async (page) => {
      expect(await page.locator('kntnt-engagement-metrics-overlay').count()).toBe(1)
    },
  },
}

/** Every order of `items`. */
const orders = <T>(items: T[]): T[][] =>
  items.length <= 1
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.filter((_, other) => other !== index)).map((rest) => [item, ...rest]),
      )

/** The key on window of the page's own globals before any script ran. */
const before = 'kntnt-engagement-metrics e2e globals before'

/** The page's own properties, names and symbols, as strings. */
const globals = (page: Page) =>
  page.evaluate((key) => {
    const own = (window as unknown as Record<symbol, string[]>)[Symbol.for(key)] ?? []
    return [...Object.getOwnPropertyNames(window), ...Object.getOwnPropertySymbols(window)]
      .map(String)
      .filter((name) => !own.includes(name) && name !== `Symbol(${key})`)
  }, before)

test.beforeEach(async ({ page }) => {
  await page.clock.install()
  // The analytics tools come first, as a site loads them in its head.
  await stubGa4(page, 'gtag')
  // Matomo loaded and ready, with only what the add-on reads: `_paq` runs
  // each command pushed to it (matomo.spec.ts has the other setups).
  await page.addInitScript(() => {
    const page = window as unknown as Record<string, unknown>
    const commands: unknown[][] = []
    page.matomoCommands = commands
    page._paq = { push: (...pushed: unknown[][]) => commands.push(...pushed) }
    page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
  })
  await page.addInitScript((key) => {
    const own = [...Object.getOwnPropertyNames(window), ...Object.getOwnPropertySymbols(window)]
    Object.defineProperty(window, Symbol.for(key), { value: own.map(String) })
  }, before)
})

for (const order of orders(Object.keys(files))) {
  test(`loaded in the order ${order.join(', ')}`, async ({ page }) => {
    const problems: string[] = []
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) problems.push(message.text())
    })
    page.on('pageerror', (error) => problems.push(error.message))
    // The fixture's own tag for the core is replaced by every file's, in this order.
    await page.route('**/article.html', async (route) => {
      const response = await route.fetch()
      const tags = order.map((name) => `<script src="${files[name]?.src}" defer></script>`)
      const body = (await response.text()).replace(
        /<script src="\/kntnt-engagement-metrics\.min\.js"[^>]*><\/script>/,
        tags.join(''),
      )
      await route.fulfill({ response, body })
    })
    await page.goto('/article.html')
    await page.clock.runFor(10_500)

    for (const name of order) await files[name]?.worked(page)
    expect(problems).toEqual([])
    expect((await globals(page)).sort()).toEqual(
      order.flatMap((name) => files[name]?.globals ?? []).sort(),
    )
  })
}
