import { type Browser, type CDPSession, expect, type Page, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import { type Name, row, rowAnnotation } from './table.js'

/**
 * The CPU budget (ADR-0015, docs/testing-strategy.md). Each scenario is the
 * main-thread task time of a page with the library less that of the same
 * page without it, in Chromium's headless shell, in real time. CPU is the
 * sum of TaskDuration from CDP's Performance.getMetrics, as in #1.
 *
 * One run is noisy by several milliseconds, so each scenario runs several
 * times, alternating without and with the library, and reports the median
 * of each. cpu-reporter.ts prints all the scenarios as one table.
 *
 * Only the idle scenario has a limit: the library may use at most 10 ms
 * more over 30 idle seconds after load. #41 sets the others once real
 * figures exist. Until the core has been made faster and smaller (#41), the
 * limit is a goal: when it fails, finish the change and report the figures
 * on #41. Do not optimise on the side, and do not raise the limit.
 */

interface Scenario {
  readonly name: Name
  /** The page, with any data- settings for the core's script tag (`tests/e2e/server.ts`). */
  readonly url: string
  /** Runs with the library, each matched by one without. Short scenarios afford more. */
  readonly runs: number
  /** Milliseconds the difference may reach, where #41 has set a limit. */
  readonly limit?: number
  /** True when the span starts before the page is opened, instead of after its load event. */
  readonly fromNavigation?: boolean
  /** Brings the opened page to where the span starts. Not measured. */
  readonly before?: (page: Page, library: boolean) => Promise<void>
  /** What happens in the measured span. */
  readonly during: (page: Page) => Promise<void>
  /** Checks, after the span of a run with the library, that the scenario did what it says. */
  readonly after?: (page: Page) => Promise<void>
}

/** The window the tests use everywhere. */
const viewport = { width: 1024, height: 768 }

/** The window's global with the page's measurer, which the core's script tag created. */
interface CoreGlobal {
  KntntEngagementMetrics?: { measurer: { isRunning: boolean; inspect(): Inspection } }
}

/** A span with no input that lasts `ms` milliseconds, in real time. */
const wait = (ms: number) => (page: Page) => page.waitForTimeout(ms)

/**
 * A reader: down a third of the window at a time to the bottom, with a pause
 * after each step. Each step is a jump, which the library's averaged scroll
 * speed takes to be slow, so the clock runs throughout.
 */
const read = (page: Page) =>
  page.evaluate(async (pause) => {
    const bottom = document.documentElement.scrollHeight - window.innerHeight
    let y = 0
    do {
      y = Math.min(y + window.innerHeight / 3, bottom)
      window.scrollTo(0, y)
      await new Promise((resolve) => setTimeout(resolve, pause))
    } while (y < bottom)
  }, 3000)

/**
 * A fast scroller: to the bottom and back, in about 2 s each way, a step
 * every frame as a fling of a wheel or a finger makes them, then a second
 * for the clock to settle once the scrolling has stopped.
 */
const fling = (page: Page) =>
  page.evaluate(async () => {
    const bottom = document.documentElement.scrollHeight - window.innerHeight
    const glide = (from: number, to: number) =>
      new Promise<void>((resolve) => {
        const start = performance.now()
        const step = () => {
          const share = Math.min(1, (performance.now() - start) / 2000)
          window.scrollTo(0, from + (to - from) * share)
          if (share < 1) setTimeout(step, 1000 / 60)
          else resolve()
        }
        step()
      })
    await glide(0, bottom)
    await glide(bottom, 0)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  })

/** Why the measurer's clock is stopped, or null while it runs. */
const stoppedBy = (page: Page) =>
  page.evaluate(
    () => (window as CoreGlobal).KntntEngagementMetrics?.measurer.inspect().stoppedBy ?? null,
  )

const budgetScenarios: readonly Scenario[] = [
  {
    // Finding the text, counting letters, the geometry measured at load and
    // the first covered-text check.
    name: 'load',
    url: '/article.html',
    runs: 5,
    fromNavigation: true,
    during: wait(2000),
  },
  {
    name: 'idle',
    url: '/article.html',
    runs: 3,
    limit: 10,
    during: wait(30_000),
  },
  {
    name: 'reading',
    url: '/article.html',
    runs: 3,
    during: read,
    after: async (page) => expect(await stoppedBy(page), 'why the clock stopped').toBeNull(),
  },
  {
    name: 'fast scrolling',
    url: '/article.html',
    runs: 5,
    during: fling,
  },
  {
    // The slides change by themselves every 3 s.
    name: 'carousel',
    url: '/carousel.html',
    runs: 3,
    during: wait(30_000),
  },
  {
    // A reading speed at which the text in the window is credited in about
    // 3 s, so that the span starts on an idle page with nothing left to
    // read. What the library does then is what the scenario measures.
    name: 'app shell',
    url: '/app-shell.html?data-reading-speed=20000',
    runs: 3,
    before: async (page, library) => {
      await page.waitForTimeout(8000)
      if (library) expect(await stoppedBy(page), 'why the clock stopped').toBe('zone-empty')
    },
    during: wait(30_000),
  },
]

/**
 * Seconds of main-thread task time since Performance.enable.
 *
 * @param cdp - A CDP session on the page, with Performance enabled.
 * @returns The sum of TaskDuration so far.
 */
async function taskDuration(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? Number.NaN
}

/**
 * Checks that the library runs on the page, or that it does not.
 *
 * @param page - The page.
 * @param library - Whether the library should run on it.
 */
async function expectRunning(page: Page, library: boolean): Promise<void> {
  const running = await page.evaluate(
    () => (window as CoreGlobal).KntntEngagementMetrics?.measurer.isRunning ?? false,
  )
  expect(running, 'whether the library runs').toBe(library)
}

/**
 * Milliseconds of main-thread CPU over one run of the scenario.
 *
 * @param browser - The browser, in which the run gets a context of its own.
 * @param baseURL - The test server's address.
 * @param scenario - The scenario.
 * @param library - Whether the run is with the library or without it.
 * @returns The task time over the scenario's measured span.
 */
async function cpu(
  browser: Browser,
  baseURL: string,
  scenario: Scenario,
  library: boolean,
): Promise<number> {
  const context = await browser.newContext({ baseURL, viewport })
  try {
    const page = await context.newPage()
    // Without the library, the core's script-tag file is served empty, so the
    // two pages differ in nothing else.
    if (!library) {
      await page.route('**/kntnt-engagement-metrics.min.js', (route) =>
        route.fulfill({ contentType: 'text/javascript', body: '' }),
      )
    }
    if (!scenario.fromNavigation) {
      await page.goto(scenario.url)
      await scenario.before?.(page, library)
      await expectRunning(page, library)
    }

    // For load, the session is opened on about:blank, before the page, and its
    // task time runs on across the navigation, which stays in the same
    // renderer. The others open it on the loaded page.
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    const start = await taskDuration(cdp)
    if (scenario.fromNavigation) await page.goto(scenario.url)
    await scenario.during(page)
    const end = await taskDuration(cdp)

    if (scenario.fromNavigation) await expectRunning(page, library)
    if (library) await scenario.after?.(page)
    return (end - start) * 1000
  } finally {
    await context.close()
  }
}

/** Milliseconds of each run, as a list to print. */
const listRuns = (values: readonly number[]) => values.map((value) => value.toFixed(1)).join(', ')

for (const scenario of budgetScenarios) {
  test(scenario.name, async ({ browser, baseURL }) => {
    const runs = { withLibrary: [] as number[], withoutLibrary: [] as number[] }
    for (let run = 0; run < scenario.runs; run++) {
      runs.withoutLibrary.push(await cpu(browser, baseURL ?? '', scenario, false))
      runs.withLibrary.push(await cpu(browser, baseURL ?? '', scenario, true))
    }

    const figures = row(scenario.name, runs, scenario.limit)
    const summary =
      `CPU, ${scenario.name}: ${figures.withLibrary.toFixed(2)} ms with the library, ` +
      `${figures.withoutLibrary.toFixed(2)} ms without, difference ${figures.difference.toFixed(2)} ms` +
      `${scenario.limit === undefined ? '' : ` (limit ${scenario.limit})`}, ` +
      `median of ${figures.runs} runs each.`
    console.log(
      `${summary} Runs with the library: ${listRuns(runs.withLibrary)}; without: ${listRuns(runs.withoutLibrary)}.`,
    )
    test
      .info()
      .annotations.push(
        { type: 'budget', description: summary },
        { type: rowAnnotation, description: JSON.stringify(figures) },
      )
    if (scenario.limit !== undefined) {
      expect(figures.difference, summary).toBeLessThanOrEqual(scenario.limit)
    }
  })
}
