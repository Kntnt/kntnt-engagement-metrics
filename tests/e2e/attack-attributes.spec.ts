import { expect, type Page, test } from '@playwright/test'
import { core, expectAllWorking, files, openAttacked } from './attack.js'

// Hostile data- attributes (docs/security.md, *Against whom*, 2): a site
// often writes its script tags' attributes from settings, and the person who
// changes a setting may not be allowed to add scripts. Every value reaches
// the library as a string, escaped by the site as it should be. The library
// must validate it, warn about it, and keep its default (docs/api-contracts.md,
// *Config*, Validation), without throwing into the page, running it as
// script, or holding the main thread.

/** The core's defaults (docs/api-contracts.md, *Config*). */
const defaults = {
  root: null,
  text: 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption',
  exclude: 'table, nav, form',
  readingSpeed: 1100,
  readingZone: [0.1, 0.8],
  scrollSpeed: 400,
  scrollAverage: 200,
  scrollRelease: 500,
  coverageInterval: 3000,
  reportingThreshold: 10,
  readingTimeMilestones: [10, 30, 60, 120, 300],
  readingRatioMilestones: [25, 50, 75, 90],
  scrollDepthMilestones: [25, 50, 75, 100],
  observe: false,
}

/** Each setting's data- attribute. */
const attributeOf = (setting: string) =>
  `data-${setting.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

/** The measurer's settings. */
const config = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          KntntEngagementMetrics: { measurer: { inspect(): { config: unknown } } }
        }
      ).KntntEngagementMetrics.measurer.inspect().config,
  )

/** The core's warnings, which start with its name. */
const coreWarnings = (warnings: string[]) =>
  warnings.filter((warning) => warning.startsWith('Kntnt Engagement Metrics: '))

/** The key on window of the count of timers the core has set. */
const timersKey = 'kntnt-engagement-metrics e2e core timers'

/**
 * Counts the timers that the core sets, from before it loads, by wrapping
 * setTimeout and counting a call when the core's script-tag file is on the
 * stack, as the CPU budget counts the core's calls (tests/budget/cpu.spec.ts).
 * Real time, not Playwright's fake clock: what a delay does is the browser's.
 */
async function countCoreTimers(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(
    ([key, file]: [string, string]) => {
      const counted = { timers: 0 }
      Object.defineProperty(window, Symbol.for(key), { value: counted })
      const setTimeout = window.setTimeout
      window.setTimeout = ((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
        if (new Error().stack?.includes(file)) counted.timers++
        return setTimeout(handler, delay, ...rest)
      }) as typeof window.setTimeout
    },
    [timersKey, files.core] as [string, string],
  )
  return () =>
    page.evaluate(
      (key) =>
        (window as unknown as Record<symbol, { timers: number } | undefined>)[Symbol.for(key)]
          ?.timers ?? 0,
      timersKey,
    )
}

/**
 * Timers the core may set in 2 s of a page where nothing happens. With the
 * defaults it sets none, or one for a covered-text check, which comes every
 * 3 s while covered text is all that stops the clock. The bound leaves room
 * for the end of a scroll and a fast scroll's release, and is still a
 * hundred times below a timer every 4 ms, the browser's shortest for a
 * timer set again and again.
 */
const idleTimers = 4

test.describe('huge values', () => {
  // A-11: a duration too long for the browser's timer overflowed it. The
  // core set its one timer for the next event with `setTimeout(fire,
  // Math.max(1, Math.ceil(next - now)))` (schedule() in
  // packages/core/src/measurer.ts), and resolveConfig() in config.ts accepts
  // any finite duration above 0. The browser takes the delay as a 32-bit
  // integer, so a delay of 2^31 ms or more wraps around, and one that wraps
  // to 0 or below fires at once. The timer then found nothing due, was set
  // again for the same far event, and fired again, every 4 ms for as long
  // as the page was open, against ADR-0006: a fast scroll with a release of
  // 3e9 ms, or covered text with a covered-text check every 3e9 ms, kept
  // the core settling about 250 times a second. The delay is now at most
  // 2^31 − 1 ms.
  test('A-11: a huge data-scroll-release sets no timer after a fast scroll', async ({ page }) => {
    const timers = await countCoreTimers(page)
    const trouble = await openAttacked(page, {
      clock: false,
      attributes: { core: { 'data-scroll-release': '3000000000' } },
    })
    // A fast scroll: 300 px every 50 ms, far above 400 px/s.
    await page.evaluate(async () => {
      for (let step = 1; step <= 6; step++) {
        window.scrollTo(0, step * 300)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    })
    await page.waitForTimeout(1_000)
    const before = await timers()
    await page.waitForTimeout(2_000)
    expect((await timers()) - before).toBeLessThanOrEqual(idleTimers)
    expect(trouble.errors).toEqual([])
  })

  test('A-11: a huge data-coverage-interval sets no timer while covered text waits', async ({
    page,
  }) => {
    const timers = await countCoreTimers(page)
    // The cookie banner covers the bottom of the zone. At this reading speed
    // the rest of the zone is credited at once, and the covered text is all
    // that is left: the clock waits for the next covered-text check.
    const trouble = await openAttacked(page, {
      fixture: 'overlays',
      query: { open: 'cookie-banner' },
      clock: false,
      attributes: {
        core: { 'data-coverage-interval': '3000000000', 'data-reading-speed': '20000' },
      },
    })
    await page.waitForTimeout(2_000)
    const before = await timers()
    await page.waitForTimeout(2_000)
    expect((await timers()) - before).toBeLessThanOrEqual(idleTimers)
    expect(trouble.errors).toEqual([])
  })

  test('a release and an interval of a day set few timers', async ({ page }) => {
    // The counterpart of the two tests above, which shows that the bound
    // holds where the timer does not overflow: a release and an interval of
    // a day.
    const timers = await countCoreTimers(page)
    await openAttacked(page, {
      fixture: 'overlays',
      query: { open: 'cookie-banner' },
      clock: false,
      attributes: {
        core: {
          'data-scroll-release': '86400000',
          'data-coverage-interval': '86400000',
          'data-reading-speed': '20000',
        },
      },
    })
    await page.evaluate(async () => {
      for (let step = 1; step <= 6; step++) {
        window.scrollTo(0, step * 300)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    })
    await page.waitForTimeout(1_000)
    const before = await timers()
    await page.waitForTimeout(2_000)
    expect((await timers()) - before).toBeLessThanOrEqual(idleTimers)
  })

  // A-12: nextMilestone() in packages/core/src/reporting.ts took the next
  // reading time milestone with `Math.min(...time)`, which passed every
  // milestone as an argument. A list of 200,000 reading time milestones,
  // which validation allows, since only shares are capped at 100, overflowed
  // the stack: every settle threw a RangeError, at start and at every
  // event after it, into the page, and getMetrics() threw too.
  test('A-12: a list of 200,000 reading time milestones throws nothing', async ({ page }) => {
    const milestones = Array.from({ length: 200_000 }, (_, index) => index + 1).join(' ')
    const trouble = await openAttacked(page, {
      attributes: { core: { 'data-reading-time-milestones': milestones } },
    })
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: true })
    expect(trouble.errors).toEqual([])
  })

  test('every attribute a megabyte long is invalid, with one warning each', async ({ page }) => {
    // Digits, which make each number Infinity, each list [Infinity] and
    // each selector invalid, since no selector starts with a digit.
    const huge = '9'.repeat(1_000_000)
    const core = Object.fromEntries(Object.keys(defaults).map((key) => [attributeOf(key), huge]))
    const trouble = await openAttacked(page, {
      attributes: {
        core: { ...core, 'data-start': huge },
        gtag: { 'data-measurement-id': huge },
        overlay: { 'data-mode': huge, 'data-hotkey': huge },
      },
    })
    expect(await config(page)).toEqual(defaults)
    // The page has not loaded the measurement ID, so the GA4 add-on sends
    // it nothing.
    await expectAllWorking(page, 10.5, { ga4Sent: false })
    expect(trouble.errors).toEqual([])
    expect(coreWarnings(trouble.warnings)).toHaveLength(Object.keys(defaults).length)
  })
})

test.describe('values that are not numbers', () => {
  /** Values for each setting that validation must reject, one warning each. */
  const invalid: Record<string, string> = {
    readingSpeed: 'fast',
    readingZone: '0.1 eighty',
    scrollSpeed: 'NaN',
    scrollAverage: 'Infinity',
    scrollRelease: '-500',
    coverageInterval: '0',
    reportingThreshold: '1e400',
    readingTimeMilestones: '10 thirty 60',
    readingRatioMilestones: '25 50 75 90 101',
    scrollDepthMilestones: '12.5 25',
    observe: 'yes',
    root: '###',
    text: 'p,',
    exclude: '[',
  }

  test('each warns once and keeps its default', async ({ page }) => {
    const attributes = Object.fromEntries(
      Object.entries(invalid).map(([key, value]) => [attributeOf(key), value]),
    )
    const trouble = await openAttacked(page, {
      attributes: { core: { ...attributes, 'data-start': 'MANUAL' } },
    })
    expect(await config(page)).toEqual(defaults)
    await expectAllWorking(page)
    expect(trouble.errors).toEqual([])
    const warnings = coreWarnings(trouble.warnings)
    expect(warnings).toHaveLength(Object.keys(invalid).length)
    for (const key of Object.keys(invalid)) {
      expect(warnings).toContainEqual(expect.stringContaining(`invalid ${key};`))
    }
  })
})

test.describe('markup and script', () => {
  /** Markup and script, as a value that a setting's form let through. */
  const payload =
    '"><script>window.attacked = 1</script><img src="x" onerror="window.attacked = 1">' +
    ' javascript:window.attacked=1 </script><svg onload="window.attacked = 1">'

  test('in every attribute of every file, nothing runs and nothing is added', async ({ page }) => {
    const dialogs: string[] = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message())
      await dialog.dismiss()
    })
    const core = Object.fromEntries(
      [...Object.keys(defaults), 'start'].map((key) => [attributeOf(key), payload]),
    )
    const trouble = await openAttacked(page, {
      attributes: {
        core,
        matomo: { 'data-site-id': payload },
        gtag: { 'data-measurement-id': payload },
        overlay: { 'data-mode': payload, 'data-hotkey': payload },
      },
    })
    expect(await config(page)).toEqual(defaults)
    // The page has not loaded the measurement IDs, so the GA4 add-on sends
    // them nothing.
    await expectAllWorking(page, 10.5, { ga4Sent: false })
    expect(await page.evaluate(() => 'attacked' in window)).toBe(false)
    // The page's own elements and the overlay's, and no more: no script,
    // image or svg came of the payload.
    expect(await page.locator('script').count()).toBe(Object.keys(files).length)
    expect(await page.locator('img, svg').count()).toBe(0)
    expect(dialogs).toEqual([])
    expect(trouble.errors).toEqual([])
  })
})

test.describe('slow selectors', () => {
  // Nested :has() is the slowest kind of selector, which is why Chromium
  // does not allow it: the selector does not parse, so validation rejects
  // it with a warning before the core ever matches it. Selectors that parse
  // but are slow to match on a large page are in attack-huge.spec.ts.
  const nested = {
    'data-root': 'article:has(:has(:has(p)))',
    'data-text': 'p:has(:has(:has(:has(:has(span)))))',
    'data-exclude': ':has(:has(*)), table',
  }

  test('nested :has() is invalid, with one warning each', async ({ page }) => {
    const trouble = await openAttacked(page, { attributes: { core: nested } })
    expect(await config(page)).toEqual(defaults)
    await expectAllWorking(page)
    expect(trouble.errors).toEqual([])
    for (const key of ['root', 'text', 'exclude']) {
      expect(coreWarnings(trouble.warnings)).toContainEqual(
        expect.stringContaining(`invalid ${key};`),
      )
    }
  })
})
