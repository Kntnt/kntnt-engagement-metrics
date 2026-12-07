import { expect, type Page } from '@playwright/test'
import { ga4Events, stubGa4 } from './ga4.js'

// What the attack tests of #50 share (`attack-*.spec.ts`). Each attack is
// made on a real page with all four script-tag files on it, as a site loads
// them, and checks what the threat model in docs/security.md and the
// promises to the host page require (docs/architecture.md, design principle
// 3; docs/api-contracts.md).

/** The four script-tag files, in the order a site loads them. */
export const files = {
  core: '/kntnt-engagement-metrics.min.js',
  matomo: '/kntnt-engagement-metrics-matomo.min.js',
  gtag: '/kntnt-engagement-metrics-gtag.min.js',
  overlay: '/kntnt-engagement-metrics-overlay.min.js',
} as const

/** One of the four script-tag files. */
export type File = keyof typeof files

/** How a test sets up the page it attacks. */
export interface Attack {
  /** The fixture in `tests/e2e/fixtures/`. Default: `article`. */
  readonly fixture?: string
  /** Other query parameters, which the fixture reads itself. */
  readonly query?: Record<string, string>
  /**
   * Attributes for each file's script tag, as a site writes them, e.g.
   * `{ core: { 'data-reading-speed': '600' } }`. The values are escaped as
   * a careful site escapes them, so that each reaches the library as it is.
   */
  readonly attributes?: Partial<Record<File, Record<string, string>>>
  /**
   * Markup at the start of the body, before the text, as a visitor's
   * comment or a site's widget may put it there. The page's scripts run
   * after it has been parsed.
   */
  readonly markup?: string
  /**
   * Stub Matomo and GA4 on the page, loaded and ready. Default: true. A test
   * that puts hostile analytics globals in their place leaves them out.
   */
  readonly analytics?: boolean
  /** Install Playwright's fake clock. Default: true. */
  readonly clock?: boolean
  /** Headers added to the fixture's response, such as a Content Security Policy. */
  readonly headers?: Record<string, string>
}

/** What went wrong in the page, as a test collects it. */
export interface Trouble {
  /** Uncaught errors and unhandled rejections in the page. */
  readonly errors: string[]
  /** The console's warnings and errors. */
  readonly warnings: string[]
}

/** An attribute value escaped for a double-quoted attribute in HTML. */
const escaped = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

/** The script tag of one file, loaded with `defer` as a site loads it. */
const tag = (file: File, attributes: Record<string, string> = {}) => {
  const written = Object.entries(attributes).map(([name, value]) => ` ${name}="${escaped(value)}"`)
  return `<script src="${files[file]}"${written.join('')} defer></script>`
}

/**
 * Stubs Matomo loaded and ready, as in together.spec.ts: `_paq` runs each
 * command pushed to it, recorded in `window.matomoCommands`, and Matomo has
 * applied its settings and has an async tracker.
 */
export async function stubMatomo(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const page = window as unknown as Record<string, unknown>
    const commands: unknown[][] = []
    page.matomoCommands = commands
    page._paq = { push: (...pushed: unknown[][]) => commands.push(...pushed) }
    page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
  })
}

/**
 * Collects what goes wrong in the page from now on: uncaught errors and the
 * console's warnings and errors.
 */
export function collect(page: Page): Trouble {
  const trouble: Trouble = { errors: [], warnings: [] }
  page.on('pageerror', (error) => trouble.errors.push(`${error.name}: ${error.message}`))
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) trouble.warnings.push(message.text())
  })
  return trouble
}

/**
 * Opens a fixture with all four script-tag files on it, in the place of the
 * fixture's own tag for the core, with the attack's attributes and markup.
 * Call it after any init script of the test's own, which then runs before
 * the stubs and the library.
 *
 * @returns What goes wrong in the page, collected from before it loads.
 */
export async function openAttacked(page: Page, attack: Attack = {}): Promise<Trouble> {
  const { fixture = 'article', attributes = {}, markup = '', analytics = true } = attack
  const trouble = collect(page)
  if (attack.clock ?? true) await page.clock.install()
  if (analytics) {
    await stubGa4(page, 'gtag')
    await stubMatomo(page)
  }
  await page.route(
    (url) => url.pathname === `/${fixture}.html`,
    async (route) => {
      const response = await route.fetch()
      const tags = (Object.keys(files) as File[]).map((file) => tag(file, attributes[file]))
      const body = (await response.text())
        .replace(/<script src="\/kntnt-engagement-metrics\.min\.js"[^>]*><\/script>/, tags.join(''))
        .replace(/<body[^>]*>/, (open) => open + markup)
      await route.fulfill({ response, body, headers: { ...response.headers(), ...attack.headers } })
    },
  )
  const query = new URLSearchParams(attack.query)
  await page.goto(`/${fixture}.html${query.size ? `?${query}` : ''}`)
  return trouble
}

/** The window as the tests read it. */
interface Global {
  KntntEngagementMetrics?: {
    measurer: { isRunning: boolean; getMetrics(): { readingTime: number } }
  }
  matomoCommands?: unknown[][]
}

/** The namespace's measurer's state: whether it runs, and its reading time. */
export const core = (page: Page) =>
  page.evaluate(() => {
    const measurer = (window as unknown as Global).KntntEngagementMetrics?.measurer
    return {
      running: measurer?.isRunning ?? false,
      readingTime: measurer?.getMetrics().readingTime ?? 0,
    }
  })

/** The Reading events that the Matomo stub has run, in order. */
export const matomoEvents = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as Global).matomoCommands ?? []).filter(
      (command) => command[0] === 'trackEvent',
    ),
  )

/** Whether the overlay's element is on the page. */
export const overlayShown = async (page: Page) =>
  (await page.locator('kntnt-engagement-metrics-overlay').count()) === 1

/**
 * Checks that all four files work on the page after `seconds` of reading:
 * the core measures, the add-ons sent its first reading time milestone to
 * the stubs, and the overlay is on the page. Needs the stubs.
 *
 * With `ga4Sent` false, the GA4 add-on must have sent nothing instead, as
 * when its tag names a measurement ID that the page has not loaded, to
 * which it sends nothing (ADR-0011).
 */
export async function expectAllWorking(
  page: Page,
  seconds = 10.5,
  { ga4Sent = true }: { ga4Sent?: boolean } = {},
): Promise<void> {
  await page.clock.runFor(seconds * 1000)
  const { running, readingTime } = await core(page)
  expect(running).toBe(true)
  expect(readingTime).toBeGreaterThanOrEqual(10)
  expect((await matomoEvents(page)).map((command) => command[2])).toContain('read 10s')
  const ga4 = (await ga4Events(page)).map(({ name }) => name)
  if (ga4Sent) expect(ga4).toContain('read_10s')
  else expect(ga4).toEqual([])
  expect(await overlayShown(page)).toBe(true)
}
