import type { Report } from '../../packages/core/src/types.js'
import { addScripts, open, received, record, scrollTo, setVisibility, viewport } from './helpers.js'
import { expect, type Page, test } from './test.js'

// The Matomo add-on's script-tag file with the core's, on a real page with
// Matomo stubbed (docs/api-contracts.md, *Matomo add-on*; ADR-0010 and
// ADR-0011).

const matomo = { src: '/kntnt-engagement-metrics-matomo.min.js' }

/** How the page has Matomo. */
type Setup = 'classic' | 'tag-manager' | 'absent'

interface Stub {
  /** Every command Matomo has run, in order. */
  tracked: unknown[][]
  /** The page's own `_paq` array, as it was before Matomo was ready. */
  snippet: unknown[][]
  /** Matomo finishes loading and applying its settings. */
  ready(): void
}

/**
 * Stubs Matomo before the page's scripts run. Matomo's tracker is
 * GPL-licensed, so it is not copied here: the stub reproduces only what the
 * add-on depends on (docs/testing-strategy.md, *Analytics stubs*).
 *
 * - **classic:** the snippet's `_paq` array, and matomo.js already loaded:
 *   `_paq` is an object whose `push` runs each command, `Matomo.initialized`
 *   is true and an async tracker exists.
 * - **tag-manager:** the container has loaded Matomo, but its tracker does
 *   not exist yet, as while it waits for consent. `ready()` creates it.
 * - **absent:** neither `_paq` nor `Matomo`, as when Matomo is blocked.
 */
async function stubMatomo(page: Page, setup: Setup): Promise<void> {
  await page.addInitScript((setup: Setup) => {
    if (setup === 'absent') return
    const page = window as unknown as Record<string, unknown>
    const tracked: unknown[][] = []
    const trackers: object[] = []
    const snippet = [['trackPageView']]
    page._paq = snippet
    page.Matomo = { initialized: setup === 'tag-manager', getAsyncTrackers: () => trackers }
    const ready = () => {
      // Matomo runs what the snippet queued, then takes every later push.
      tracked.push(...snippet)
      page._paq = { push: (...commands: unknown[][]) => tracked.push(...commands) }
      trackers.push({})
      ;(page.Matomo as { initialized: boolean }).initialized = true
    }
    page.matomo = { tracked, snippet: [...snippet], ready } satisfies Stub
    if (setup === 'classic') ready()
  }, setup)
}

/** The Reading events Matomo has run, in order. */
const events = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { matomo: Stub }).matomo.tracked.filter(
      (command) => command[0] === 'trackEvent',
    ),
  )

/** The page's `_paq` while Matomo is not ready: still the snippet's array. */
const snippet = (page: Page) => page.evaluate(() => (window as unknown as { _paq: unknown })._paq)

/**
 * The Matomo event that ADR-0010's table gives for a report, worked out
 * here from the table, not from the add-on's code.
 */
const expected = (report: Report, title: string): unknown[] => {
  if (report.type === 'summary') {
    return ['trackEvent', 'Reading', 'read time', title, report.addedReadingTime]
  }
  const action = {
    readingTime: `read ${report.value}s`,
    readingRatio: `read ${report.value}%`,
    scrollDepth: `scroll ${report.value}%`,
  }[report.metric]
  return ['trackEvent', 'Reading', action, title]
}

/** The reports the core emitted so far, as the Matomo events they should become. */
const reported = async (page: Page) => {
  const title = await page.title()
  return (await received(page))
    .filter(({ via }) => via === 'receiver')
    .map(({ report }) => expected(report, title))
}

/** Uncaught errors in the page, and the console's errors. */
const collectErrors = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

test('classic setup: every report becomes its Matomo event, in order', async ({ page }) => {
  await stubMatomo(page, 'classic')
  await addScripts(page, [matomo])
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  await scrollTo(page, (await viewport(page)).maxScroll / 2)
  await page.clock.runFor(12_000)
  await setVisibility(page, 'hidden')

  const sent = await events(page)
  expect(sent[0]).toEqual([
    'trackEvent',
    'Reading',
    'read 10s',
    'Why we stopped counting page views',
  ])
  expect(sent.at(-1)?.slice(0, 3)).toEqual(['trackEvent', 'Reading', 'read time'])
  expect(sent.some((command) => String(command[2]).startsWith('scroll '))).toBe(true)
  expect(sent).toEqual(await reported(page))
  for (const [, , action] of sent.slice(0, -1)) {
    expect(action).toMatch(/^(read|scroll) (\d+)(s|%)$/)
  }
})

test('Tag Manager: nothing is pushed before Matomo is ready, then everything in order', async ({
  page,
}) => {
  await stubMatomo(page, 'tag-manager')
  await addScripts(page, [matomo])
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  await page.clock.runFor(12_000)

  // Reports have come, but none has reached Matomo, nor its queue: a push
  // now would run before the container has applied its settings.
  expect((await reported(page)).length).toBeGreaterThan(0)
  expect(await events(page)).toEqual([])
  expect(await snippet(page)).toEqual([['trackPageView']])

  // Ready, Matomo gets what waits with the next report: here the scroll
  // depth milestones of a scroll to the end.
  await page.evaluate(() => (window as unknown as { matomo: Stub }).matomo.ready())
  expect(await events(page)).toEqual([])
  await scrollTo(page, (await viewport(page)).maxScroll)
  const sent = await events(page)
  expect(sent.at(-1)).toEqual([
    'trackEvent',
    'Reading',
    'scroll 100%',
    'Why we stopped counting page views',
  ])
  expect(sent).toEqual(await reported(page))

  // And the summary when the page is hidden.
  await setVisibility(page, 'hidden')
  expect((await events(page)).at(-1)?.slice(0, 3)).toEqual(['trackEvent', 'Reading', 'read time'])
  expect(await events(page)).toEqual(await reported(page))
})

test('Tag Manager: what waits is sent when the page is hidden, without a later report', async ({
  page,
}) => {
  await stubMatomo(page, 'tag-manager')
  await addScripts(page, [matomo])
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  await page.clock.runFor(12_000)
  await setVisibility(page, 'hidden')
  expect(await events(page)).toEqual([])

  await setVisibility(page, 'visible')
  await page.evaluate(() => (window as unknown as { matomo: Stub }).matomo.ready())
  // Hidden again at once: no whole second has been added, so the core
  // emits no summary that could carry what waits.
  const before = (await reported(page)).length
  await setVisibility(page, 'hidden')
  expect(await reported(page)).toHaveLength(before)

  const sent = await events(page)
  expect(sent[0]?.[2]).toBe('read 10s')
  expect(sent.at(-1)?.[2]).toBe('read time')
  expect(sent).toEqual(await reported(page))
})

test('absent: one warning when the page is left, and no error', async ({ page }) => {
  const errors = collectErrors(page)
  // Each warning is kept in the origin's localStorage, which the next page
  // reads. Playwright delivers neither an exposed function's calls nor
  // console messages from a page that is being left.
  await page.addInitScript(() => {
    const warn = console.warn
    console.warn = (...args: unknown[]) => {
      const kept = JSON.parse(localStorage.getItem('warnings') ?? '[]')
      kept.push(args.join(' '))
      localStorage.setItem('warnings', JSON.stringify(kept))
      warn(...args)
    }
  })
  const warnings = async (): Promise<string[]> =>
    JSON.parse((await page.evaluate(() => localStorage.getItem('warnings'))) ?? '[]')
  await stubMatomo(page, 'absent')
  await addScripts(page, [matomo])
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  await page.clock.runFor(12_000)
  await setVisibility(page, 'hidden')
  await setVisibility(page, 'visible')
  await page.clock.runFor(3_000)

  expect((await reported(page)).length).toBeGreaterThan(1)
  // The add-on made no Matomo of its own.
  expect(
    await page.evaluate(() => [
      typeof (window as unknown as Record<string, unknown>)._paq,
      typeof (window as unknown as Record<string, unknown>).Matomo,
    ]),
  ).toEqual(['undefined', 'undefined'])
  expect(await warnings()).toEqual([])

  await page.goto('/short.html')
  await expect.poll(async () => (await warnings()).length).toBe(1)
  // Give a second warning every chance to arrive.
  await page.waitForTimeout(500)
  expect(await warnings()).toEqual([expect.stringContaining('Matomo was not ready')])
  expect(errors).toEqual([])
})

test("single-page app: an earlier view's reports never reach a Matomo ready only after reset()", async ({
  page,
}) => {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  await stubMatomo(page, 'absent')
  await addScripts(page, [matomo])
  await open(page, 'article', { visibility: 'visible' })
  await record(page)
  // A view the site keeps out of Matomo, which it does not load there.
  await page.evaluate(() => {
    document.title = 'A private view'
  })
  await page.clock.runFor(12_000)
  expect((await reported(page)).length).toBeGreaterThan(0)

  // The app shows another view, resets the measurer, and loads Matomo.
  await page.evaluate(() => {
    document.title = 'A public view'
    const global = window as unknown as {
      KntntEngagementMetrics: { measurer: { reset(): void } }
    } & Record<string, unknown>
    global.KntntEngagementMetrics.measurer.reset()
    const tracked: unknown[][] = []
    global.matomo = { tracked, snippet: [], ready() {} } satisfies Stub
    global._paq = { push: (...commands: unknown[][]) => tracked.push(...commands) }
    global.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
  })
  await page.clock.runFor(12_000)
  await setVisibility(page, 'hidden')

  const sent = await events(page)
  expect(sent[0]?.slice(2)).toEqual(['read 10s', 'A public view'])
  expect(sent.at(-1)?.slice(2, 4)).toEqual(['read time', 'A public view'])
  expect(sent.filter((command) => command[3] !== 'A public view')).toEqual([])
  expect(warnings).toEqual([expect.stringContaining('Matomo was not ready')])
})

/** The site's own code that ends a view while a report is delivered. */
const stoppers = {
  summary: 'a receiver of the summary',
  milestone: 'a receiver of a milestone',
  listener: "a listener on the summary, added before the add-on's",
} as const

interface Spa {
  KntntEngagementMetrics: {
    measurer: {
      start(): void
      stop(): void
      reset(): void
      subscribe(receiver: (report: Report) => void): () => void
    }
  }
  matomo: Stub
}

for (const [stopper, description] of Object.entries(stoppers)) {
  test(`single-page app: an earlier view's reports never reach a Matomo ready on a later view when ${description} calls stop()`, async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text())
    })
    await stubMatomo(page, 'absent')
    if (stopper === 'listener') {
      // Before the page's scripts, and so before the add-on's listener, as
      // an inline script above the add-on's script tag adds it.
      await page.addInitScript(() => {
        document.addEventListener(
          'kntnt-engagement-metrics:summary',
          () => (window as unknown as Spa).KntntEngagementMetrics.measurer.stop(),
          { once: true },
        )
      })
    }
    await addScripts(page, [matomo])
    await open(page, 'article', { visibility: 'visible' })
    // A view the site keeps out of Matomo, which it does not load there.
    await page.evaluate((stopper) => {
      document.title = 'A private view'
      const { measurer } = (window as unknown as Spa).KntntEngagementMetrics
      if (stopper === 'listener') return
      const unsubscribe = measurer.subscribe((report) => {
        if (report.type !== stopper) return
        unsubscribe()
        measurer.stop()
      })
    }, stopper)
    await page.clock.runFor(12_000)

    // The app leaves the view, shows another, loads Matomo there and starts
    // measuring again.
    await page.evaluate(() => {
      const global = window as unknown as Spa & Record<string, unknown>
      global.KntntEngagementMetrics.measurer.stop()
      document.title = 'A public view'
      const tracked: unknown[][] = []
      global.matomo = { tracked, snippet: [], ready() {} } satisfies Stub
      global._paq = { push: (...commands: unknown[][]) => tracked.push(...commands) }
      global.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
      global.KntntEngagementMetrics.measurer.start()
    })
    await page.clock.runFor(12_000)
    await setVisibility(page, 'hidden')

    const sent = await events(page)
    expect(sent[0]?.slice(2)).toEqual(['read 10s', 'A public view'])
    expect(sent.at(-1)?.slice(2, 4)).toEqual(['read time', 'A public view'])
    expect(sent.filter((command) => command[3] !== 'A public view')).toEqual([])
    expect(warnings).toEqual([expect.stringContaining('Matomo was not ready')])
  })
}

/** The site's own code that ends a view during a milestone, and shows the next. */
const resetters = {
  receiver: 'a receiver of a milestone',
  listener: "a listener on the milestones, added before the add-on's",
} as const

for (const [resetter, description] of Object.entries(resetters)) {
  test(`single-page app: an earlier view's reports never reach a Matomo that ${description} makes ready on the next view right after reset()`, async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text())
    })
    // Matomo's container has loaded, but its tracker is created only on the
    // next view, as when the visitor consents there.
    await stubMatomo(page, 'tag-manager')
    if (resetter === 'listener') {
      // Before the page's scripts, and so before the add-on's listener, as
      // an inline script above the add-on's script tag adds it. The site's
      // router, run by the first scroll depth milestone: it ends the view,
      // shows the next one, and there Matomo becomes ready, all before it
      // returns.
      await page.addInitScript(() => {
        const route = (event: Event) => {
          const report = (event as CustomEvent<Report>).detail
          if (report.type !== 'milestone' || report.metric !== 'scrollDepth') return
          document.removeEventListener('kntnt-engagement-metrics:milestone', route)
          const global = window as unknown as Spa
          global.KntntEngagementMetrics.measurer.reset()
          document.title = 'View two'
          global.matomo.ready()
        }
        document.addEventListener('kntnt-engagement-metrics:milestone', route)
      })
    }
    await addScripts(page, [matomo])
    await open(page, 'article', { visibility: 'visible' })
    await page.evaluate((resetter) => {
      document.title = 'View one'
      if (resetter === 'listener') return
      const global = window as unknown as Spa
      const { measurer } = global.KntntEngagementMetrics
      // The same router, as a receiver.
      const unsubscribe = measurer.subscribe((report) => {
        if (report.type !== 'milestone' || report.metric !== 'scrollDepth') return
        unsubscribe()
        measurer.reset()
        document.title = 'View two'
        global.matomo.ready()
      })
    }, resetter)
    // View one reaches the threshold, and its first milestones end it.
    await page.clock.runFor(12_000)
    await page.clock.runFor(12_000)
    await setVisibility(page, 'hidden')

    // View one's reports were held while Matomo was not ready, and its end
    // dropped them before Matomo became ready. Its scroll depth milestone,
    // which the router ran on, does not come with view two's title either.
    const sent = await events(page)
    expect(sent[0]?.slice(2)).toEqual(['read 10s', 'View two'])
    expect(sent.at(-1)?.slice(2, 4)).toEqual(['read time', 'View two'])
    expect(sent.filter((command) => command[3] !== 'View two')).toEqual([])
    expect(warnings).toEqual([expect.stringContaining('Matomo was not ready')])
  })
}

for (const first of [false, true]) {
  test(`the add-on's file ${first ? 'before' : 'after'} the core's gives no error`, async ({
    page,
  }) => {
    const errors = collectErrors(page)
    await stubMatomo(page, 'classic')
    await addScripts(page, [matomo], { first })
    await open(page, 'article', { visibility: 'visible' })
    await record(page)
    await page.clock.runFor(12_000)
    await setVisibility(page, 'hidden')

    const sent = await events(page)
    expect(sent[0]?.[2]).toBe('read 10s')
    expect(sent.at(-1)?.[2]).toBe('read time')
    expect(sent).toEqual(await reported(page))
    expect(errors).toEqual([])
  })
}
