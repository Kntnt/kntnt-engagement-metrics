import { expect, type Page, test } from '@playwright/test'
import type { Metrics } from '../../packages/core/src/types.js'
import {
  addScripts,
  inspect,
  metrics,
  open,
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
