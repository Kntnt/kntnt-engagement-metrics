import { expect, type Page, test } from '@playwright/test'
import {
  core,
  expectAllWorking,
  matomoEvents,
  openAttacked,
  overlayShown,
  type Trouble,
} from './attack.js'
import { ga4Events } from './ga4.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// Polluted prototypes: properties added to Object.prototype and
// Array.prototype before the library loads, as a script on the page can add
// them, or a parser on the page with a prototype pollution bug, which sets
// plain values such as strings, lists and objects from a URL or from JSON.
// The library must neither throw into the page nor stop, and must take its
// settings and its measurement IDs from its own script tags and from the
// analytics tools on the page, not from the prototypes (docs/security.md,
// *Against whom*, 1 and 2).

/** The window as the tests read it. */
interface Global {
  KntntEngagementMetrics: {
    measurer: { inspect(): { config: Record<string, unknown> }; getMetrics(): Metrics }
  }
}

interface Metrics {
  readonly readingTime: number
  readonly scrollDepth: number
}

/**
 * Adds `properties` to `Object.prototype` before the page's scripts run, as
 * a parser with a prototype pollution bug adds them: enumerable and
 * writable, like any property set by assignment.
 */
const pollute = (page: Page, properties: Record<string, unknown>) =>
  page.addInitScript((properties) => {
    for (const [name, value] of Object.entries(properties)) {
      ;(Object.prototype as Record<string, unknown>)[name] = value
    }
  }, properties)

/** The measurer's settings. */
const config = (page: Page) =>
  page.evaluate(
    () => (window as unknown as Global).KntntEngagementMetrics.measurer.inspect().config,
  )

/** The text of the buttons in the overlay's closed shadow root. */
const overlayButtons = (page: Page) =>
  page.evaluate((key) => {
    const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
    return [...(root?.querySelectorAll('button') ?? [])].map((button) => button.textContent)
  }, shadowRoots)

test.describe('settings added to Object.prototype', () => {
  // The script-tag files read their data- attributes from the tag's
  // dataset, a DOMStringMap. For a name the tag does not have, the dataset
  // gives the property of its prototype chain, which ends in
  // Object.prototype. The ESM entries read their options from plain objects,
  // which inherit from it too.

  // A-6: the GA4 add-on takes send_to IDs from Object.prototype. Its
  // script-tag file reads `script.dataset.measurementId` (boot() in
  // packages/gtag/src/boot.ts), and on every send it reads
  // `window.google_tag_manager` and `window.google_tag_data`, which the
  // window inherits from Object.prototype where Google's tag has not set
  // them (loadedIds() in packages/gtag/src/tool.ts). A prototype pollution
  // bug elsewhere on the page then sends the visitors' events to the
  // attacker's GA property.
  test('A-6: the GA4 add-on takes no measurement ID from data-measurement-id on the prototype', async ({
    page,
  }) => {
    test.fail(true, 'A-6: a polluted measurementId sets send_to')
    await pollute(page, { measurementId: 'G-ATTACKER' })
    const trouble = await openAttacked(page)
    await expectAllWorking(page)
    for (const { params } of await ga4Events(page)) expect(params).not.toHaveProperty('send_to')
    expect(trouble.errors).toEqual([])
  })

  test("A-6: the GA4 add-on takes no measurement ID from Google's globals on the prototype", async ({
    page,
  }) => {
    test.fail(true, 'A-6: polluted Google globals set send_to')
    await pollute(page, {
      google_tag_manager: { 'G-ATTACKER': {} },
      google_tag_data: { tidr: { container: { 'GTM-X': { destinations: ['G-ATTACKER2'] } } } },
    })
    const trouble = await openAttacked(page)
    await expectAllWorking(page)
    for (const { params } of await ga4Events(page)) expect(params).not.toHaveProperty('send_to')
    expect(trouble.errors).toEqual([])
  })

  // A-7: the core takes its settings from Object.prototype. parseDataset()
  // in packages/core/src/config.ts reads `dataset[key]` for every setting
  // and `dataset.start`, and resolveConfig() reads `input?.[key]` of a plain
  // object, so a polluted `start` keeps the core from starting and a
  // polluted `readingSpeed` replaces the default.
  test('A-7: the core takes no settings from the prototype', async ({ page }) => {
    test.fail(true, 'A-7: polluted settings reach the core')
    await pollute(page, { readingSpeed: '7', start: 'manual' })
    await openAttacked(page)
    expect((await config(page)).readingSpeed).toBe(1100)
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: true })
  })

  // A-8: the overlay takes its mode and hotkey from Object.prototype: boot()
  // in packages/overlay/src/boot.ts reads them from the tag's dataset. The
  // overlay is never to run in production (docs/security.md, *Overlay*).
  test('A-8: the overlay takes no mode from the prototype', async ({ page }) => {
    test.fail(true, 'A-8: a polluted mode reaches the overlay')
    await pollute(page, { mode: 'check' })
    await recordShadowRoots(page)
    await openAttacked(page)
    expect(await overlayShown(page)).toBe(true)
    expect(await overlayButtons(page)).not.toContain('Start')
  })
})

/**
 * A visit that leans on what the browser's option dictionaries decide, whose
 * members the browser reads through the prototype chain, and checks that
 * the library did all it should: every scroll event counts, so that scroll
 * depth reaches 1, the add-ons get every report, not just the first, and
 * the overlay's hotkey hides and shows it again and again.
 */
async function expectVisitCounted(page: Page, trouble: Trouble): Promise<void> {
  await expectAllWorking(page)
  // Down the page a third of a window at a time, each step a scroll event.
  const steps = await page.evaluate(() =>
    Math.ceil(
      (document.documentElement.scrollHeight - window.innerHeight) / (window.innerHeight / 3),
    ),
  )
  for (let step = 1; step <= steps; step++) {
    await page.evaluate((step) => window.scrollTo(0, (step * window.innerHeight) / 3), step)
    await page.clock.runFor(3_000)
  }
  const { scrollDepth } = await page.evaluate(() =>
    (window as unknown as Global).KntntEngagementMetrics.measurer.getMetrics(),
  )
  expect(scrollDepth).toBe(1)
  const sent = (await matomoEvents(page)).map((command) => command[2])
  expect(sent).toEqual(expect.arrayContaining(['read 10s', 'read 30s', 'scroll 100%']))
  const names = (await ga4Events(page)).map(({ name }) => name)
  expect(names).toEqual(expect.arrayContaining(['read_10s', 'read_30s', 'scroll_100pct']))
  // The hotkey hides the overlay's element and shows it again, each time.
  const hidden = () =>
    page.$eval('kntnt-engagement-metrics-overlay', (overlay) => (overlay as HTMLElement).hidden)
  for (const expected of [true, false, true, false]) {
    await page.keyboard.press('Control+Shift+KeyD')
    expect(await hidden()).toBe(expected)
  }
  expect(trouble.errors).toEqual([])
}

test.describe('members of option dictionaries added to Object.prototype', () => {
  test('the library reads, reports and listens as without them', async ({ page }) => {
    await pollute(page, {
      // AddEventListenerOptions, for every listener of all four files,
      // other than once, which A-9 below covers.
      capture: true,
      passive: false,
      // CustomEventInit, for the core's DOM events.
      bubbles: true,
      cancelable: true,
      composed: true,
      // MutationObserverInit, ShadowRootInit and CheckVisibilityOptions.
      attributes: true,
      characterData: true,
      serializable: true,
      delegatesFocus: true,
      checkOpacity: true,
      checkVisibilityCSS: true,
    })
    await expectVisitCounted(page, await openAttacked(page))
  })

  // A-9: every listener of all four files takes `once` from Object.prototype.
  // They pass options objects without it: `{ passive: true, signal }` in
  // listen() in packages/core/src/measurer.ts and in presence.ts, and
  // `{ signal }` in the add-ons' boot.ts and connect.ts and in the overlay's
  // overlay.ts. A polluted `once: true` removes each after its first event:
  // the core stops following the scroll after the first scroll event, the
  // add-ons' script-tag files send only the first milestone and the first
  // summary, and the overlay's hotkey never works, since the first key of
  // Ctrl+Shift+D removes its listener.
  test('A-9: a once on Object.prototype leaves every listener in place', async ({ page }) => {
    test.fail(true, 'A-9: a polluted once removes every listener after one event')
    await pollute(page, { once: true })
    await expectVisitCounted(page, await openAttacked(page))
  })
})

test.describe('methods and accessors on the prototypes', () => {
  test('enumerable methods, as old libraries added them, change nothing', async ({ page }) => {
    // As Prototype.js and MooTools added them: enumerable, so that any
    // for...in over an object or an array would meet them.
    await page.addInitScript(() => {
      const add = (target: object, name: string, value: unknown) =>
        Object.defineProperty(target, name, { value, enumerable: true, writable: true })
      add(Object.prototype, 'extend', function extend() {
        throw new Error('Object.prototype.extend was called')
      })
      add(Array.prototype, 'each', function each() {
        throw new Error('Array.prototype.each was called')
      })
      add(Array.prototype, 'last', function last() {
        throw new Error('Array.prototype.last was called')
      })
    })
    await expectVisitCounted(page, await openAttacked(page))
  })

  test('a then on Object.prototype never reaches the library', async ({ page }) => {
    // With a function `then` on Object.prototype, every object is a
    // thenable, and a promise resolved with one, or an await of one, calls
    // it, which lets a script take over the library's promises. The getter
    // records each read made with one of the library's files on the stack,
    // as such a resolve makes it, and gives nothing, so that Playwright's
    // own promises in the page are left alone.
    await page.addInitScript(() => {
      const reads: string[] = []
      Object.defineProperty(window, Symbol.for('then reads'), { value: reads })
      Object.defineProperty(Object.prototype, 'then', {
        configurable: true,
        get() {
          const stack = new Error().stack ?? ''
          if (stack.includes('/kntnt-engagement-metrics')) reads.push(stack)
          return undefined
        },
      })
    })
    await expectVisitCounted(page, await openAttacked(page))
    const reads = await page.evaluate(
      () => (window as unknown as Record<symbol, string[]>)[Symbol.for('then reads')],
    )
    expect(reads).toEqual([])
  })

  test('methods and setters replaced by wrappers, as instrumentation replaces them, change nothing', async ({
    page,
  }) => {
    // Monitoring and polyfill scripts wrap the built-in methods, and watch
    // assignments with setters. These wrappers behave as the originals do,
    // so any difference is the library's. A wrapper that misbehaves is a
    // hostile script, which can stop the measurer anyway (docs/security.md,
    // *Severity*, low).
    await page.addInitScript(() => {
      const wrap = (target: object, name: PropertyKey) => {
        const original = Reflect.get(target, name) as (...args: unknown[]) => unknown
        Object.defineProperty(target, name, {
          configurable: true,
          writable: true,
          value(this: unknown, ...args: unknown[]) {
            return original.apply(this, args)
          },
        })
      }
      const methods = [
        'push',
        'map',
        'filter',
        'sort',
        'includes',
        'some',
        'every',
        'flatMap',
        'at',
      ]
      for (const name of [...methods, Symbol.iterator]) wrap(Array.prototype, name)
      for (const name of ['hasOwnProperty', 'toString', 'valueOf']) wrap(Object.prototype, name)
      // A setter for the namespace's name, which the core assigns on window,
      // that keeps the value as the window's own property, as a script that
      // watches new globals does.
      Object.defineProperty(Object.prototype, 'KntntEngagementMetrics', {
        configurable: true,
        set(value) {
          Object.defineProperty(this, 'KntntEngagementMetrics', {
            value,
            configurable: true,
            writable: true,
            enumerable: true,
          })
        },
      })
    })
    await expectVisitCounted(page, await openAttacked(page))
  })
})
