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
import { expect, type Page, test } from './test.js'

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

/** What the metrics changed by between `before` and `after`. */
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

for (const mode of ['check', 'inspect']) {
  test(`in ${mode} mode the overlay takes no room in a flex or grid body with a gap`, async ({
    page,
  }) => {
    await addScripts(page, [{ src: overlay.src, 'data-mode': mode }])
    await open(page, 'article')
    for (const layout of ['flex; flex-direction: column', 'grid']) {
      await page.addStyleTag({ content: `body { display: ${layout}; gap: 40px }` })
      // The body's height with the overlay's element in it, and without:
      // hidden, it takes no part in the layout at all.
      const heights = await page.evaluate(() => {
        const host = document.querySelector('kntnt-engagement-metrics-overlay') as HTMLElement
        const height = () => document.body.getBoundingClientRect().height
        const shown = height()
        host.hidden = true
        const hidden = height()
        host.hidden = false
        return { shown, hidden }
      })
      expect(heights.shown, layout).toBe(heights.hidden)
    }
  })
}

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
 * placed on its box as the core measured it, with the sides from the page's
 * own layout. Text that is not rendered, such as a closed accordion, has no
 * box and is not drawn.
 */
const expected = (page: Page): Promise<Picture> =>
  page.evaluate(() => {
    const { measurer } = (window as unknown as { KntntEngagementMetrics: { measurer: Measurer } })
      .KntntEngagementMetrics
    const { zone, covered, text } = measurer.inspect()
    return {
      zone: [zone.top, zone.bottom],
      covered: covered.map(([top, bottom]) => [top, bottom]),
      text: text
        .filter(({ box }) => box.bottom > box.top)
        .map(({ node, box: { top, bottom }, credited }) => {
          const rect = node.getBoundingClientRect()
          const at = (share: number) => top + share * (bottom - top)
          return {
            box: [rect.left, top, rect.right, bottom],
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

/** The reports the HUD lists. */
const listed = (page: Page) =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    return [...(root?.querySelectorAll('li') ?? [])].map((item) => item.textContent)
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
  expect(await listed(page)).toEqual(latest)
})

test('in inspect mode nothing is drawn for text that is not rendered', async ({ page }) => {
  await addScripts(page, [inspector])
  await open(page, 'dynamic')
  // The case this guards: Chromium gives the text in the closed <details>
  // a box, on top of the paragraph after it.
  const [hiddenTop, hiddenBottom] = await box(page, '#notes-1')
  expect(hiddenBottom - hiddenTop).toBeGreaterThan(0)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  // Long enough to stop the clock, so that the overlay and the test agree.
  await page.clock.runFor(120_000)
  expect((await inspect(page)).stoppedBy).toBe('zone-empty')
  expectSame(await drawn(page), await expected(page))
})

test('in inspect mode clipped text is drawn as far as it is shown', async ({ page }) => {
  // The case this guards: a paragraph's rect runs on under the clip, over
  // the text after it, while the core measures only the part shown.
  await addScripts(page, [inspector])
  await open(page, 'clipped', { query: { case: 'preview' } })
  const [, paragraphBottom] = await box(page, '#clipped')
  const [foldTop, foldBottom] = await box(page, '.fold')
  expect(paragraphBottom).toBeGreaterThan(foldBottom)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.clock.runFor(120_000)
  expect((await inspect(page)).stoppedBy).toBe('zone-empty')

  // The preview's box is the fold's: the two lines shown, credited in full.
  const ids = (await inspect(page)).text.map(({ id }) => id)
  const picture = await drawn(page)
  const preview = picture.text[ids.indexOf('clipped')]
  expectSame([preview?.box[1], preview?.box[3]], [foldTop, foldBottom])
  expectSame(preview?.credited, [[foldTop, foldBottom]])
  expectSame(picture, await expected(page))
})

test('in inspect mode nothing is drawn for text folded away', async ({ page }) => {
  await addScripts(page, [inspector])
  await open(page, 'clipped', { query: { case: 'max-height' } })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.clock.runFor(120_000)
  const inspection = await inspect(page)
  expect(inspection.stoppedBy).toBe('zone-empty')
  // Each text element but the folded paragraph has a box.
  expect((await drawn(page)).text.length).toBe(inspection.text.length - 1)
  expectSame(await drawn(page), await expected(page))
})

/** Where the HUD's slider with this name is on the page: its middle. */
async function slider(page: Page, name: string): Promise<{ x: number; y: number }> {
  const middle = await page.evaluate(
    ([key, name]) => {
      const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
      const label = [...(root?.querySelectorAll('label') ?? [])].find(
        (label) => label.firstChild?.textContent === name,
      )
      const rect = label?.querySelector('input')?.getBoundingClientRect()
      return rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    },
    [shadowRoots, name] as const,
  )
  if (!middle) throw new Error(`No slider "${name}"`)
  return middle
}

/** Moves the slider with this name to its end, `End`, or its start, `Home`, with the keyboard. */
async function slide(page: Page, name: string, to: 'End' | 'Home'): Promise<void> {
  const { x, y } = await slider(page, name)
  // A click moves the slider to where it lands, and focuses it.
  await page.mouse.click(x, y)
  await page.keyboard.press(to)
}

test("the page's own elements keep their attributes and inline styles", async ({ page }) => {
  // Each element's attributes and inline style, read before the overlay
  // attaches at DOMContentLoaded, and every change made to them later.
  await page.addInitScript(() => {
    const tag = 'kntnt-engagement-metrics-overlay'
    const snapshot = () =>
      [...document.querySelectorAll(`:not(${tag})`)].map((node) => [
        node.localName,
        ...[...node.attributes].map(({ name, value }) => `${name}=${value}`),
        (node as HTMLElement).style?.cssText ?? '',
      ])
    const changes: string[] = []
    const record = window as unknown as Record<string, unknown>
    record.snapshot = snapshot
    record.changes = changes
    document.addEventListener('DOMContentLoaded', () => {
      record.before = snapshot()
      const ours = (node: Node) => node.nodeName.toLowerCase() === tag
      new MutationObserver((mutations) => {
        for (const { type, target, attributeName, addedNodes, removedNodes } of mutations) {
          const nodes = [...addedNodes, ...removedNodes]
          // The overlay adds its own element, and only that, and hides and
          // shows it.
          if (ours(target) || (nodes.length && nodes.every(ours))) continue
          changes.push(`${type} ${target.nodeName} ${attributeName}`)
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      })
    })
  })
  await addScripts(page, [inspector])
  await open(page, 'article')

  await page.clock.runFor(30_000)
  await scrollTo(page, 900)
  await page.clock.runFor(30_000)
  await slide(page, 'Zone bottom', 'End')
  await page.keyboard.press('Control+Shift+KeyD')
  await page.keyboard.press('Control+Shift+KeyD')
  await page.clock.runFor(30_000)

  const { before, after, changes } = await page.evaluate(() => {
    const record = window as unknown as Record<string, () => unknown>
    return { before: record.before, after: record.snapshot?.(), changes: record.changes }
  })
  expect((await inspect(page)).letters.credited).toBeGreaterThan(0)
  expect(after).toEqual(before)
  expect(changes).toEqual([])
})

test('the sliders change the configuration', async ({ page }) => {
  await addScripts(page, [inspector])
  await open(page, 'article')
  const settings = async () => {
    const { readingSpeed, readingZone, scrollSpeed } = (await inspect(page)).config
    return { readingSpeed, readingZone, scrollSpeed }
  }
  expect(await settings()).toEqual({
    readingSpeed: 1100,
    readingZone: [0.1, 0.8],
    scrollSpeed: 400,
  })

  await slide(page, 'Reading speed', 'End')
  await slide(page, 'Zone top', 'Home')
  await slide(page, 'Scroll speed', 'End')
  expect(await settings()).toEqual({ readingSpeed: 3000, readingZone: [0, 0.8], scrollSpeed: 1000 })
  expect(await shown(page)).toEqual(
    expect.arrayContaining(['3000 letters/min', '0 %', '80 %', '1000 px/s']),
  )

  // The layer shows the new zone at once: the whole window.
  await slide(page, 'Zone bottom', 'End')
  expect((await inspect(page)).config.readingZone).toEqual([0, 1])
  const { height } = page.viewportSize() ?? { height: 0 }
  expectSame((await drawn(page)).zone, [0, height])

  // The top stops 10 % above the bottom.
  await slide(page, 'Zone top', 'End')
  expect((await inspect(page)).config.readingZone).toEqual([0.9, 1])
})

test('closing the overlay with the hotkey stops its updates', async ({ page }) => {
  await addScripts(page, [inspector])
  await open(page, 'article')
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  // Counts the overlay's calls to inspect() and the changes in its shadow root.
  await page.evaluate((key) => {
    const record = window as unknown as {
      inspected: number
      changed: number
      KntntEngagementMetrics: { measurer: Measurer }
    }
    record.inspected = 0
    record.changed = 0
    const { measurer } = record.KntntEngagementMetrics
    const inspect = measurer.inspect
    measurer.inspect = () => {
      record.inspected++
      return inspect()
    }
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    new MutationObserver((mutations) => {
      record.changed += mutations.length
    }).observe(root as Node, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
  }, shadowRoots)
  /** The calls and changes since the last time this was asked. */
  const updates = () =>
    page.evaluate(() => {
      const record = window as unknown as Record<string, number>
      const counts = { inspected: record.inspected, changed: record.changed }
      record.inspected = 0
      record.changed = 0
      return counts
    })
  const visible = () =>
    page.evaluate(() =>
      document.querySelector('kntnt-engagement-metrics-overlay')?.checkVisibility(),
    )

  await page.clock.runFor(1000)
  const { inspected, changed } = await updates()
  expect(inspected).toBe(4)
  expect(changed).toBeGreaterThan(0)

  await page.keyboard.press('Control+Shift+KeyD')
  expect(await visible()).toBe(false)
  await updates()
  await page.clock.runFor(10_000)
  expect(await updates()).toEqual({ inspected: 0, changed: 0 })

  await page.keyboard.press('Control+Shift+KeyD')
  expect(await visible()).toBe(true)
  await page.clock.runFor(1000)
  // Once at opening, then every 250 ms.
  expect((await updates()).inspected).toBe(5)
})
