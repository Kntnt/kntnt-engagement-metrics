import type { Page } from '@playwright/test'
import type { Config, Inspection, Metrics, Report } from '../../packages/core/src/types.js'

/** The defaults the scenarios rely on, from docs/api-contracts.md. */
export const readingSpeed = 1100
export const readingZone = 0.667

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
  const query = new URLSearchParams({ ...dataAttributes(options.config), ...options.attributes })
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
 * does.
 */
function fakeVisibility(initial: DocumentVisibilityState) {
  let state = initial
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  ;(window as unknown as Global).setVisibility = (next) => {
    state = next
    document.dispatchEvent(new Event('visibilitychange'))
  }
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

/** Seconds that reading `letters` takes at the default reading speed. */
export const seconds = (letters: number) => (letters / readingSpeed) * 60
