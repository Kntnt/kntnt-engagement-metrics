import { expect, type Page, test } from '@playwright/test'
import type { Measurer, Metrics } from '../../packages/core/src/types.js'
import {
  addScripts,
  box,
  inspect,
  metrics,
  open,
  received,
  record,
  recordShadowRoots,
  scrollTo,
  shadowRoots,
} from './helpers.js'

// The overlay's script-tag file in check mode, on a real page with the
// core's (docs/api-contracts.md, *Overlay*; ADR-0014).

const overlay = { src: '/kntnt-engagement-metrics-overlay.min.js', 'data-mode': 'check' }

/** What the overlay shows: the text of each shown element that has text of its own. */
const shown = (page: Page) =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    return [...(root?.querySelectorAll('*') ?? [])]
      .filter((node) => node.checkVisibility())
      .flatMap((node) =>
        [...node.childNodes]
          .filter((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())
          .map((child) => child.textContent?.trim() ?? ''),
      )
  }, shadowRoots)

/** Clicks the overlay's shown button with this label, with the mouse, where it is on the page. */
async function press(page: Page, label: string): Promise<void> {
  const box = await page.evaluate(
    ([key, label]) => {
      const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
      const button = [...(root?.querySelectorAll('button') ?? [])].find(
        (button) => button.checkVisibility() && button.textContent === label,
      )
      const rect = button?.getBoundingClientRect()
      return rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    },
    [shadowRoots, label] as const,
  )
  if (!box) throw new Error(`No button "${label}" is shown`)
  await page.mouse.click(box.x, box.y)
}

/** What the metrics grew by between `before` and `after`. */
const added = (before: Metrics, after: Metrics): Metrics => ({
  readingTime: after.readingTime - before.readingTime,
  readingRatio: after.readingRatio - before.readingRatio,
  scrollDepth: after.scrollDepth - before.scrollDepth,
})

test.beforeEach(async ({ page }) => {
  await recordShadowRoots(page)
})

test('in check mode only the button is visible, in a closed shadow root', async ({ page }) => {
  await addScripts(page, [overlay])
  await open(page, 'article')
  expect(await shown(page)).toEqual(['Start'])

  const rendering = await page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    const shown = [...(root?.querySelectorAll('*') ?? [])].filter((node) => node.checkVisibility())
    const button = shown.find((node) => node.localName === 'button')
    return {
      hosts: document.querySelectorAll('kntnt-engagement-metrics-overlay').length,
      open: root?.host.shadowRoot !== null,
      adopted: root?.adoptedStyleSheets.length,
      styleElements: root?.querySelectorAll('style').length,
      // Nothing is shown beside the button, only the elements that hold it.
      besides: shown.filter((node) => !button || !node.contains(button)).length,
    }
  }, shadowRoots)
  expect(rendering).toEqual({ hosts: 1, open: false, adopted: 1, styleElements: 0, besides: 0 })

  await press(page, 'Start')
  expect(await shown(page)).toEqual(['Stop'])
})

test('start, then stop, gives the change in getMetrics() between the two', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await addScripts(page, [overlay])
  await open(page, 'article')
  // Paused, the page's clock stands still between the steps, so the
  // overlay and the test read the metrics at the same moments.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.clock.runFor(5_000)

  const before = await metrics(page)
  await press(page, 'Start')
  await page.clock.runFor(20_000)
  await scrollTo(page, 700)
  await page.clock.runFor(15_000)
  await press(page, 'Stop')
  const after = await metrics(page)

  const change = added(before, after)
  expect(change.readingTime).toBeGreaterThan(10)
  expect(change.readingRatio).toBeGreaterThan(0)
  expect(change.scrollDepth).toBeGreaterThan(0)

  // The card rounds for reading at a glance.
  const card = await shown(page)
  expect(card.slice(0, 2)).toEqual(['Time passed', '35 s'])
  const value = (label: string) => Number.parseFloat(card[card.indexOf(label) + 1] ?? '')
  expect(Math.abs(value('Reading time') - change.readingTime)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(value('Reading ratio') - change.readingRatio * 100)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(value('Scroll depth') - change.scrollDepth * 100)).toBeLessThanOrEqual(0.5)

  // The JSON has the exact values.
  await press(page, 'Copy JSON')
  await expect.poll(() => shown(page)).toContain('Copied')
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  expect(copied).toEqual({
    url: page.url(),
    title: 'Why we stopped counting page views',
    elapsed: 35,
    added: change,
    config: (await inspect(page)).config,
  })
})

test('no network request is made', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await addScripts(page, [overlay])
  await open(page, 'article')
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))

  await press(page, 'Start')
  await page.clock.runFor(30_000)
  await press(page, 'Stop')
  await press(page, 'Copy JSON')
  await expect.poll(() => shown(page)).toContain('Copied')
  expect(requests).toEqual([])
})

test("the overlay's tag may come before the core's", async ({ page }) => {
  await addScripts(page, [overlay], { first: true })
  await open(page, 'article')
  expect(await shown(page)).toEqual(['Start'])
})

// Inspect mode, the default (docs/api-contracts.md, *Overlay*).

const inspector = { src: '/kntnt-engagement-metrics-overlay.min.js' }

/** A span `[top, bottom]` or a box `[left, top, right, bottom]` in window px. */
type Span = number[]

/** What a picture of the measurement shows: the zone, the covered strips and each text's credit. */
interface Picture {
  zone: Span
  covered: Span[]
  text: { box: Span; credited: Span[] }[]
}

/**
 * What the layer draws, read from where its elements are on the page. The
 * zone, the strips and the text boxes are told apart by their classes.
 */
const drawn = (page: Page): Promise<Picture> =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    const all = (selector: string, within: ParentNode | undefined = root) => [
      ...(within?.querySelectorAll(selector) ?? []),
    ]
    const span = (node: Element) => {
      const rect = node.getBoundingClientRect()
      return [rect.top, rect.bottom]
    }
    const corners = (node: Element) => {
      const rect = node.getBoundingClientRect()
      return [rect.left, rect.top, rect.right, rect.bottom]
    }
    const zone = all('.zone')
    if (zone.length !== 1 || !zone[0]?.checkVisibility()) throw new Error('No zone is drawn')
    return {
      zone: span(zone[0]),
      covered: all('.covered').map(span),
      text: all('.text').map((text) => ({
        box: corners(text),
        credited: all('.credited', text).map(span),
      })),
    }
  }, shadowRoots)

/**
 * What the layer should draw: inspect(), with each text element's credit
 * placed on its box in the page's own layout.
 */
const expected = (page: Page): Promise<Picture> =>
  page.evaluate(() => {
    const { measurer } = (window as unknown as { KntntEngagementMetrics: { measurer: Measurer } })
      .KntntEngagementMetrics
    const { zone, covered, text } = measurer.inspect()
    return {
      zone: [zone.top, zone.bottom],
      covered: covered.map(([top, bottom]) => [top, bottom]),
      text: text.map(({ node, credited }) => {
        const rect = node.getBoundingClientRect()
        const at = (share: number) => rect.top + share * rect.height
        return {
          box: [rect.left, rect.top, rect.right, rect.bottom],
          credited: credited.map(([start, end]) => [at(start), at(end)]),
        }
      }),
    }
  })

/**
 * Asserts that two pictures have the same shape and agree to within half a
 * pixel, which layout may round to.
 */
function expectSame(actual: unknown, wanted: unknown, path = 'picture'): void {
  if (typeof wanted === 'number') {
    expect(typeof actual, path).toBe('number')
    expect(Math.abs((actual as number) - wanted), path).toBeLessThanOrEqual(0.5)
  } else if (Array.isArray(wanted)) {
    expect(Array.isArray(actual) ? actual.length : actual, `${path}.length`).toBe(wanted.length)
    for (const [i, value] of wanted.entries()) {
      expectSame((actual as unknown[])[i], value, `${path}[${i}]`)
    }
  } else {
    for (const [key, value] of Object.entries(wanted as object)) {
      expectSame((actual as Record<string, unknown>)[key], value, `${path}.${key}`)
    }
  }
}

/** The HUD's rows as [term, value]. */
const hud = (page: Page) =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    return [...(root?.querySelectorAll('dt') ?? [])].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ])
  }, shadowRoots)

test('in inspect mode the layer and the HUD appear, drawn from inspect()', async ({ page }) => {
  await addScripts(page, [inspector])
  // The cookie banner covers the bottom of the zone.
  await open(page, 'overlays', { query: { open: 'cookie-banner' } })
  await record(page)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  // Long enough to credit the zone's text and stop the clock, so that the
  // overlay's latest update and the test see the same state.
  await page.clock.runFor(120_000)
  await scrollTo(page, 600)
  await page.clock.runFor(120_000)

  const inspection = await inspect(page)
  expect(inspection.stoppedBy).toBe('zone-empty')
  expect(inspection.covered.length).toBeGreaterThan(0)
  expect(inspection.text.some(({ credited }) => credited.length)).toBe(true)
  // Only the banner covers text: the overlay's own layer and HUD do not.
  const [bannerTop] = await box(page, '#cookie-banner')
  for (const [top] of inspection.covered) expect(top).toBeGreaterThanOrEqual(bannerTop - 20)
  expectSame(await drawn(page), await expected(page))

  const { readingTime, readingRatio, scrollDepth } = inspection.metrics
  expect(await hud(page)).toEqual([
    ['Reading time', `${readingTime.toFixed(1)} s`],
    ['Reading ratio', `${Math.round(readingRatio * 100)} %`],
    ['Scroll depth', `${Math.round(scrollDepth * 100)} %`],
    ['Clock', 'stopped (zone-empty)'],
  ])
  // The latest reports, newest first.
  const label = {
    readingTime: 'Reading time',
    readingRatio: 'Reading ratio',
    scrollDepth: 'Scroll depth',
  }
  const latest = (await received(page))
    .filter(({ via }) => via === 'receiver')
    .map(({ report }) =>
      report.type === 'milestone'
        ? `${label[report.metric]} ${report.value} ${report.metric === 'readingTime' ? 's' : '%'}`
        : `Summary +${report.addedReadingTime} s`,
    )
    .reverse()
    .slice(0, 5)
  expect(latest.length).toBeGreaterThan(0)
  expect(await shown(page)).toEqual(expect.arrayContaining(latest))
})
