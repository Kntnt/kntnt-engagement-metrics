import type { Page } from '@playwright/test'
import type { Config, Inspection, Metrics, Report } from '../../packages/core/src/types.js'

/** The defaults the scenarios rely on, from docs/api-contracts.md. */
export const readingSpeed = 1100
export const readingZone = [0.1, 0.8] as const

interface Global {
  KntntEngagementMetrics: {
    measurer: {
      getMetrics(): Metrics
      inspect(): Inspection
      subscribe(receiver: (report: Report) => void): () => void
    }
  }
  setVisibility(state: DocumentVisibilityState): void
  received: Received[]
}

/** A report as the page received it: by a `subscribe()` receiver, or as a DOM event. */
export interface Received {
  readonly via: 'receiver' | 'event'
  readonly report: Report
}

export interface OpenOptions {
  /** Settings for the measurer, written as data- attributes on the core's script tag. */
  config?: Partial<Config>
  /** Attributes for the core's script tag as a site writes them, e.g. `{ 'data-start': 'manual' }`. */
  attributes?: Record<string, string>
  /** Fake the page's visibility from the start, so a test can change it. */
  visibility?: DocumentVisibilityState
  /** Other query parameters, which the fixture reads itself, such as overlays.html's `open`. */
  query?: Record<string, string>
}

/**
 * Opens a fixture with Playwright's fake clock installed, so that minutes of
 * reading take milliseconds with page.clock.runFor(). The fixture loads the
 * core's script-tag file with `defer`, and the server adds the options'
 * data- attributes to its tag (`server.ts`). The measurer has started when
 * this returns, because a deferred script runs before the load event that
 * page.goto() waits for.
 */
export async function open(page: Page, fixture: string, options: OpenOptions = {}): Promise<void> {
  await page.clock.install()
  if (options.visibility) await page.addInitScript(fakeVisibility, options.visibility)
  const query = new URLSearchParams({
    ...dataAttributes(options.config),
    ...options.attributes,
    ...options.query,
  })
  await page.goto(`/${fixture}.html${query.size ? `?${query}` : ''}`)
}

/**
 * Settings as the data- attributes that give them (`docs/api-contracts.md`,
 * *Config*): `readingSpeed: 600` is `data-reading-speed="600"`, a list is
 * numbers separated by spaces, and a boolean is `true` or `false`.
 */
function dataAttributes(config: Partial<Config> = {}): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const [key, value] of Object.entries(config)) {
    // A null root means the default, which no attribute is.
    if (value === null || value === undefined) continue
    const name = `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
    attributes[name] = Array.isArray(value) ? value.join(' ') : String(value)
  }
  return attributes
}

/**
 * Runs in the page before its scripts. Headless Chromium is always visible,
 * so hidden pages are faked: document.visibilityState follows a variable
 * that window.setVisibility() changes, firing visibilitychange as a browser
 * does. The getters are replaced on Document.prototype, where the library
 * reads them, for a name in the page can shadow the document's own.
 */
export function fakeVisibility(initial: DocumentVisibilityState) {
  let state = initial
  Object.defineProperty(Document.prototype, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  Object.defineProperty(Document.prototype, 'hidden', {
    configurable: true,
    get: () => state === 'hidden',
  })
  ;(window as unknown as Global).setVisibility = (next) => {
    state = next
    document.dispatchEvent(new Event('visibilitychange'))
  }
}

/**
 * Adds script tags to the fixture as it is served, each loaded with `defer`
 * as a site would load it: after the core's tag, or before it with `first`.
 * Use it for the add-ons' and the overlay's script-tag files. Call it
 * before open().
 *
 * @param tags - Each tag's attributes, e.g. `{ src: '/x.min.js', 'data-mode': 'check' }`.
 */
export async function addScripts(
  page: Page,
  tags: Record<string, string>[],
  { first = false } = {},
): Promise<void> {
  const html = tags
    .map((tag) => {
      const attributes = Object.entries(tag).map(([name, value]) => ` ${name}="${value}"`)
      return `<script${attributes.join('')} defer></script>`
    })
    .join('')
  await page.route(
    (url) => url.pathname.endsWith('.html'),
    async (route) => {
      const response = await route.fetch()
      const page = await response.text()
      const body = first
        ? page.replace('<script src="/kntnt-engagement-metrics.min.js"', (core) => html + core)
        : page.replace('</head>', `${html}</head>`)
      await route.fulfill({ response, body })
    },
  )
}

/** The key on `window` of the shadow roots that recordShadowRoots() records. */
export const shadowRoots = 'kntnt-engagement-metrics e2e shadow roots'

/**
 * Records every shadow root the page attaches, closed ones too, in the
 * array `window[Symbol.for(shadowRoots)]`. The overlay renders in a closed
 * shadow root, which Playwright's locators cannot enter, so the tests look
 * inside it through this record. Call it before open().
 */
export async function recordShadowRoots(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const roots: ShadowRoot[] = []
    Object.defineProperty(window, Symbol.for(key), { value: roots })
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init)
      roots.push(root)
      return root
    }
  }, shadowRoots)
}

/** Changes the faked visibility. Needs `visibility` in open(). */
export async function setVisibility(page: Page, state: DocumentVisibilityState): Promise<void> {
  await page.evaluate((next) => (window as unknown as Global).setVisibility(next), state)
}

/** The measurer's current metrics. */
export async function metrics(page: Page): Promise<Metrics> {
  return page.evaluate(() =>
    (window as unknown as Global).KntntEngagementMetrics.measurer.getMetrics(),
  )
}

/**
 * Records every report from now on, both by a `subscribe()` receiver and as
 * the DOM events on document, in the order they arrive. Reading the record
 * with received() does not settle the measurer, so it shows exactly what the
 * timer and the page's own events emitted.
 */
export async function record(page: Page): Promise<void> {
  await page.evaluate(() => {
    const global = window as unknown as Global
    const log: Received[] = []
    global.received = log
    global.KntntEngagementMetrics.measurer.subscribe((report) =>
      log.push({ via: 'receiver', report }),
    )
    for (const type of ['milestone', 'summary']) {
      document.addEventListener(`kntnt-engagement-metrics:${type}`, (event) =>
        log.push({ via: 'event', report: (event as CustomEvent<Report>).detail }),
      )
    }
  })
}

/** What record() has recorded so far. */
export async function received(page: Page): Promise<Received[]> {
  return page.evaluate(() => (window as unknown as Global).received)
}

/**
 * The reports that the receiver got, as `metric value` for milestones and
 * `summary seconds` for summaries, which reads well in a failure.
 */
export async function reports(page: Page): Promise<string[]> {
  return (await received(page))
    .filter(({ via }) => via === 'receiver')
    .map(({ report }) => name(report))
}

/** A report as `metric value` or `summary seconds`. */
export const name = (report: Report): string =>
  report.type === 'milestone'
    ? `${report.metric} ${report.value}`
    : `summary ${report.addedReadingTime}`

/** An inspection, with each text element's node replaced by its id. */
export type PageInspection = Omit<Inspection, 'text'> & {
  text: { id: string; letters: number; credited: [number, number][] }[]
}

/** The measurer's current inspection, in a form that survives serialisation. */
export async function inspect(page: Page): Promise<PageInspection> {
  return page.evaluate(() => {
    const inspection = (window as unknown as Global).KntntEngagementMetrics.measurer.inspect()
    return {
      ...inspection,
      text: inspection.text.map(({ node, letters, credited }) => ({
        id: node.id,
        letters,
        credited: credited.map(([start, end]) => [start, end] as [number, number]),
      })),
    }
  })
}

/**
 * Scrolls to `y`, clamped to the page, and waits for the scroll event, so
 * that the measurer has seen the new position before the clock runs on.
 */
export async function scrollTo(page: Page, y: number): Promise<void> {
  await page.evaluate(
    (target) =>
      new Promise<void>((resolve) => {
        const end = Math.max(
          0,
          Math.min(target, document.documentElement.scrollHeight - window.innerHeight),
        )
        if (Math.abs(window.scrollY - end) < 1) return resolve()
        window.addEventListener('scroll', () => resolve(), { once: true })
        window.scrollTo(0, end)
      }),
    y,
  )
}

/** The page's scroll range and window height. */
export async function viewport(page: Page): Promise<{ height: number; maxScroll: number }> {
  return page.evaluate(() => ({
    height: window.innerHeight,
    maxScroll: document.documentElement.scrollHeight - window.innerHeight,
  }))
}

/**
 * Letters of the article's text inside the window band `[top, bottom]`, in
 * window coordinates, computed from the page's own layout and independently
 * of the library: each text element counts the share of its height inside
 * the band. With no band, all letters.
 */
export async function lettersIn(
  page: Page,
  band: [number, number] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
): Promise<number> {
  return page.evaluate(([top, bottom]: [number, number]) => {
    const selector = 'article :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption)'
    let letters = 0
    for (const node of document.querySelectorAll(selector)) {
      const count = node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0
      const rect = node.getBoundingClientRect()
      const inside = Math.min(rect.bottom, bottom) - Math.max(rect.top, top)
      letters += count * Math.max(0, Math.min(1, inside / rect.height))
    }
    return letters
  }, band)
}

/**
 * Credited letters of the text inside the window band `[top, bottom]`: each
 * credited share of an element is placed on the box that the shares are of,
 * the element's box cut to the clips around it, and counts the letters of
 * its part inside the band. The counterpart of lettersIn().
 */
export async function creditedIn(page: Page, band: [number, number]): Promise<number> {
  return page.evaluate(([top, bottom]: [number, number]) => {
    const { measurer } = (window as unknown as Global).KntntEngagementMetrics
    let letters = 0
    for (const { letters: count, box, credited } of measurer.inspect().text) {
      const height = box.bottom - box.top
      for (const [start, end] of credited) {
        const inside =
          Math.min(box.top + end * height, bottom) - Math.max(box.top + start * height, top)
        if (inside > 0) letters += (inside / height) * count
      }
    }
    return letters
  }, band)
}

/** The box of the element that `selector` matches, as `[top, bottom]` in window coordinates. */
export async function box(page: Page, selector: string): Promise<[number, number]> {
  return page.$eval(selector, (node) => {
    const rect = node.getBoundingClientRect()
    return [rect.top, rect.bottom] as [number, number]
  })
}

/** Seconds that reading `letters` takes at the default reading speed. */
export const seconds = (letters: number) => (letters / readingSpeed) * 60

/** Milliseconds in `n` minutes, for page.clock.runFor(). */
export const minutes = (n: number) => n * 60_000

/** The default reading ratio milestones, from docs/api-contracts.md, as reports() names them. */
export const ratioMilestones = [25, 50, 75, 90].map((value) => `readingRatio ${value}`)

/** The reading ratio milestones reported so far. */
export const ratioReports = async (page: Page) =>
  (await reports(page)).filter((report) => report.startsWith('readingRatio'))

/** Letters as the library counts them in plain English text. */
export const count = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Letters of the elements `selector` matches, from the page's own text. */
export const letters = (page: Page, selector: string) =>
  page.$$eval(selector, (nodes) =>
    nodes.reduce((sum, node) => sum + (node.textContent?.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0),
  )

/** The text element with `id` in an inspection. */
export const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/**
 * Opens `fixture` with the case `name` in place, which the fixture reads
 * from `?case=`, and with any settings for the measurer.
 */
export const openCase = (page: Page, fixture: string, name: string, config: Partial<Config> = {}) =>
  open(page, fixture, { config, query: { case: name } })

/** The page's count of the covered-text check's hit tests, once the test counts them. */
interface HitTests {
  hitTests: number
}

/**
 * Counts the covered-text check's hit tests from now on, by wrapping
 * `elementFromPoint` on `Document.prototype`, where the core calls it.
 * hitTests() reads the count.
 */
export const countHitTests = (page: Page) =>
  page.evaluate(() => {
    const counted = window as unknown as HitTests
    const hitTest = Document.prototype.elementFromPoint
    counted.hitTests = 0
    Document.prototype.elementFromPoint = function (this: Document, x: number, y: number) {
      counted.hitTests++
      return hitTest.call(this, x, y)
    }
  })

/** The hit tests counted since countHitTests(). */
export const hitTests = (page: Page) =>
  page.evaluate(() => (window as unknown as HitTests).hitTests)

/** The page's count of the geometry's measurements, once the test counts them. */
interface Measurements {
  measurements: number
}

/**
 * Counts the geometry's measurements from now on, by counting how often the
 * document's scroll height is read: once in every measurement, and nowhere
 * else in the core. The getter is wrapped on `Element.prototype`, where the
 * core may read it. measurements() reads the count.
 */
export const countMeasurements = (page: Page) =>
  page.evaluate(() => {
    const counted = window as unknown as Measurements
    const html = document.documentElement
    const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
    counted.measurements = 0
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      enumerable: true,
      get(this: Element) {
        if (this === html) counted.measurements++
        return height?.get?.call(this)
      },
    })
  })

/** The measurements counted since countMeasurements(). */
export const measurements = (page: Page) =>
  page.evaluate(() => (window as unknown as Measurements).measurements)

/**
 * Stubs Matomo loaded and ready, before the page's scripts run, with only
 * what the Matomo add-on reads: `_paq` runs each command pushed to it,
 * recorded in `window.matomoCommands`, and Matomo has applied its settings
 * and has an async tracker. matomo.spec.ts has the other setups.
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
