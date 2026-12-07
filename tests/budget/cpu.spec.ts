import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  expect,
  type Page,
  test,
} from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import {
  type CountName,
  type Counts,
  countKinds,
  countNames,
  countsOf,
  exceeded,
  type Limits,
  localFactor,
  loosened,
  type Name,
  onRunner,
  type Row,
  row,
  rowAnnotation,
} from './table.js'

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
 * Time is noisy, so each scenario also counts the work behind it, which
 * hardly depends on how busy the machine is: the core's geometry
 * measurements, hit tests and computed-style reads, and the page's layouts
 * and style recalculations (#45). Counting costs time of its own, so the
 * counts come from runs with the library that are not timed, and the core is
 * not changed for them: countCalls() wraps the browser's functions before
 * the core loads.
 *
 * Every scenario has a limit on its difference and a ceiling on each count,
 * set from three CI runs by the rule in docs/testing-strategy.md (#47). The
 * budget is a requirement: a scenario that exceeds a limit or a ceiling
 * fails, and the agent stops and raises it with the maintainer, with the
 * figures. Do not optimise on the side, and do not raise a limit or a
 * ceiling. Outside CI, the limits and ceilings are loosened (localFactor).
 */

/** A scenario (docs/testing-strategy.md, Budgets). */
interface Scenario {
  readonly name: Name
  /** The page, with any data- settings for the core's script tag (`tests/e2e/server.ts`). */
  readonly url: string
  /** Runs with the library, each matched by one without. Short scenarios afford more. */
  readonly runs: number
  /** True when the span starts before the page is opened, instead of after its load event. */
  readonly fromNavigation?: boolean
  /** Brings the opened page to where the span starts. Not measured. */
  readonly before?: (page: Page, library: boolean) => Promise<void>
  /** What happens in the measured span. */
  readonly during: (page: Page) => Promise<void>
  /** Checks, after the span of a run with the library, that the scenario did what it says. */
  readonly after?: (page: Page) => Promise<void>
  /** Its limit on time and its ceiling on each count, on CI's runners. */
  readonly limits: Limits
}

/** The window the tests use everywhere. */
const viewport = { width: 1024, height: 768 }

/** The core's script-tag file, as the test server serves it. */
const coreFile = '/kntnt-engagement-metrics.min.js'

/**
 * Counting runs per scenario, after the timed runs. One is enough, because
 * the counts hardly vary between runs of the same commit, and the ceilings'
 * margins take what varies. In 13 CI runs of the core at `053daa8` and
 * `6b67651`, most counts were the same in every run. Reading's hit tests
 * were 126, and 146 or 152 in three runs, when one more covered-text check
 * fell in its span. Fast scrolling's were 326 to 355, and the carousel's
 * page recalculated style 62 to 66 times. Once, in an earlier run, fast
 * scrolling counted 1 geometry measurement, with its 26 style reads, where
 * every other run counted none. Each counting run of the long scenarios
 * adds half a minute or more.
 */
const countingRuns = 1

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

/**
 * The scenarios, each with its limits for CI's runners (docs/testing-strategy.md,
 * Budgets). They come from the medians of three CI runs at `6b67651`
 * (47713425689, 47713428649 and 47713431457), given in each comment as the
 * difference in milliseconds and then the counts in the table's order:
 * - **the limit** is twice the median difference, rounded up to a whole
 *   millisecond;
 * - **each ceiling** is the median count plus the larger of 10 % and a margin
 *   of its own, rounded up: 1 for geometry measurements, layouts and style
 *   recalculations, and 30 for hit tests and computed-style reads, a little
 *   more than one covered-text check or one geometry measurement makes on the
 *   article, 26 each.
 */
const budgetScenarios: readonly Scenario[] = [
  {
    // Finding the text, counting letters, the geometry measured at load and
    // the first covered-text check.
    name: 'load',
    url: '/article.html',
    runs: 5,
    fromNavigation: true,
    during: wait(2000),
    // 7.05 ms; 5, 23, 130, 1 and 1.
    limits: {
      limit: 15,
      ceilings: { measurements: 6, hitTests: 53, styleReads: 160, layouts: 2, styleRecalcs: 2 },
    },
  },
  {
    name: 'idle',
    url: '/article.html',
    runs: 3,
    during: wait(30_000),
    // 5.29 ms; 0, 230, 0, 0 and 0.
    limits: {
      limit: 11,
      ceilings: { measurements: 1, hitTests: 260, styleReads: 30, layouts: 1, styleRecalcs: 1 },
    },
  },
  {
    name: 'reading',
    url: '/article.html',
    runs: 3,
    during: read,
    after: async (page) => expect(await stoppedBy(page), 'why the clock stopped').toBeNull(),
    // 6.80 ms; 0, 126, 0, 0 and 0.
    limits: {
      limit: 14,
      ceilings: { measurements: 1, hitTests: 156, styleReads: 30, layouts: 1, styleRecalcs: 1 },
    },
  },
  {
    name: 'fast scrolling',
    url: '/article.html',
    runs: 5,
    during: fling,
    // 22.53 ms; 0, 352, 0, 0 and 0.
    limits: {
      limit: 46,
      ceilings: { measurements: 1, hitTests: 388, styleReads: 30, layouts: 1, styleRecalcs: 1 },
    },
  },
  {
    // The slides change by themselves every 3 s.
    name: 'carousel',
    url: '/carousel.html',
    runs: 3,
    during: wait(30_000),
    // 13.15 ms; 9, 130, 154, 1 and 64.
    limits: {
      limit: 27,
      ceilings: { measurements: 10, hitTests: 160, styleReads: 184, layouts: 2, styleRecalcs: 71 },
    },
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
    // 0.55 ms; 0, 0, 0, 0 and 0.
    limits: {
      limit: 2,
      ceilings: { measurements: 1, hitTests: 30, styleReads: 30, layouts: 1, styleRecalcs: 1 },
    },
  },
]

/**
 * Chromium's metrics of the page since Performance.enable, by name:
 * TaskDuration, the seconds of main-thread task time, and LayoutCount and
 * RecalcStyleCount, the layouts and style recalculations, among others.
 *
 * @param cdp - A CDP session on the page, with Performance enabled.
 * @returns Each metric's value so far.
 */
async function pageMetrics(cdp: CDPSession): Promise<Readonly<Record<string, number>>> {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]))
}

/** The counts that are the page's, by the name of the Chromium metric that gives each. */
const pageCounts = { layouts: 'LayoutCount', styleRecalcs: 'RecalcStyleCount' } as const

/** A count that is the page's, from Chromium's metrics. */
type PageCount = keyof typeof pageCounts

/**
 * Whether a count is the page's, from Chromium's metrics, rather than the
 * core's calls, which countCalls() counts.
 *
 * @param name - The count's name.
 * @returns True for a count of the page's.
 */
const isPageCount = (name: CountName): name is PageCount => name in pageCounts

/** The core's calls that a counting run counts in the page: the counts that are not the page's. */
type Calls = Record<Exclude<CountName, PageCount>, number>

/** The property of the window where countCalls() keeps its counts. */
const callsKey = '__kntntBudgetCalls'

/** What countCalls() is given, as it runs in the page, apart from the test's module. */
interface CallsOptions {
  /** The property of the window where it keeps its counts. */
  readonly key: string
  /** The core's script-tag file, which tells the core's calls in their stacks. */
  readonly file: string
}

/**
 * Counts the core's calls of the browser functions that its work costs, from
 * outside the core, which is not changed for counting. Runs in the page as
 * an init script, before any of the page's scripts, so that the load
 * scenario's counts start with the core's. A call counts only when the core
 * makes it, which its script-tag file in the stack tells, so neither the
 * page's own calls nor the scenario's count.
 *
 * - **Geometry measurements** are reads of the document's scroll height,
 *   which each measurement makes once, to cache maxScroll (docs/algorithm.md,
 *   Geometry). The e2e tests count them the same way.
 * - **Hit tests** are calls of document.elementFromPoint, which only the
 *   covered-text check makes.
 * - **Computed-style reads** are calls of getComputedStyle.
 *
 * Capturing a stack on each call costs time, which is why the counting runs
 * are not timed.
 *
 * @param options - Where to keep the counts, and the core's file, which tells its calls.
 */
function countCalls({ key, file }: CallsOptions): void {
  // The page has no access to the test's module, so the calls are named here.
  const calls: Calls = { measurements: 0, hitTests: 0, styleReads: 0 }
  Object.defineProperty(window, key, { value: calls })
  const byCore = () => new Error().stack?.includes(file) === true
  const getStyle = window.getComputedStyle
  window.getComputedStyle = (element, pseudo) => {
    if (byCore()) calls.styleReads++
    return getStyle.call(window, element, pseudo)
  }
  const hitTest = Document.prototype.elementFromPoint
  Document.prototype.elementFromPoint = function (this: Document, x: number, y: number) {
    if (byCore()) calls.hitTests++
    return hitTest.call(this, x, y)
  }
  const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    enumerable: true,
    get(this: Element) {
      if (this === document.documentElement && byCore()) calls.measurements++
      return height?.get?.call(this)
    },
  })
}

/**
 * The core's calls that countCalls() has counted in the page so far.
 *
 * @param page - The page.
 * @returns The counts, none on a page that has none, such as the
 *   about:blank that the load scenario starts on.
 */
const countedCalls = (page: Page) =>
  page.evaluate(
    (key): Partial<Calls> => (window as unknown as Record<string, Calls | undefined>)[key] ?? {},
    callsKey,
  )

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

/** Where a scenario's runs take place. */
interface Bench {
  /** The browser, in which each run gets a context of its own. */
  readonly browser: Browser
  /** The test server's address. */
  readonly baseURL: string
}

/** How a run of a scenario goes: timed without the library or with it, or counting with it. */
type RunKind = 'without' | 'with' | 'counting'

/** What a run reads at the start and at the end of its span. */
interface Reading {
  /** Chromium's metrics of the page, from pageMetrics(). */
  readonly metrics: Readonly<Record<string, number>>
  /** The core's calls, read only in a counting run. */
  readonly calls?: Partial<Calls>
}

/** What a run reads over the scenario's measured span. */
interface Span {
  /** The reading at the start of the span. */
  readonly start: Reading
  /** The reading at its end. */
  readonly end: Reading
}

/**
 * A metric of Chromium's in a reading.
 *
 * @param reading - What a run read at the start or at the end of its span.
 * @param name - The metric's name, such as TaskDuration.
 * @returns The metric's value, or NaN if the reading lacks it.
 */
const metric = (reading: Reading, name: string) => reading.metrics[name] ?? Number.NaN

/**
 * Milliseconds of main-thread CPU over one timed run of the scenario.
 *
 * @param bench - Where the run takes place.
 * @param scenario - The scenario.
 * @param kind - Whether the run is with the library or without it.
 * @returns The task time over the scenario's measured span.
 */
async function cpu(bench: Bench, scenario: Scenario, kind: 'without' | 'with'): Promise<number> {
  const { start, end } = await run(bench, scenario, kind)
  return (metric(end, 'TaskDuration') - metric(start, 'TaskDuration')) * 1000
}

/**
 * What the core does over one counting run of the scenario: a run with the
 * library that counts its work instead of timing it.
 *
 * @param bench - Where the run takes place.
 * @param scenario - The scenario.
 * @returns The counts over the scenario's measured span.
 */
async function count(bench: Bench, scenario: Scenario): Promise<Counts> {
  const { start, end } = await run(bench, scenario, 'counting')
  return countsOf((name) =>
    isPageCount(name)
      ? metric(end, pageCounts[name]) - metric(start, pageCounts[name])
      : (end.calls?.[name] ?? 0) - (start.calls?.[name] ?? 0),
  )
}

/**
 * Runs the scenario once, and reads the page at the start and at the end of
 * its measured span.
 *
 * @param bench - Where the run takes place.
 * @param scenario - The scenario.
 * @param kind - Timed without the library or with it, or counting with it.
 * @returns The readings at the start and at the end of the span.
 */
async function run(bench: Bench, scenario: Scenario, kind: RunKind): Promise<Span> {
  const library = kind !== 'without'
  const context = await bench.browser.newContext({ baseURL: bench.baseURL, viewport })
  try {
    const page = await newPage(context, kind)
    if (!scenario.fromNavigation) await arrive(page, scenario, library)
    const span = await readSpan(page, scenario, kind)
    if (scenario.fromNavigation) await expectRunning(page, library)
    if (library) await scenario.after?.(page)
    return span
  } finally {
    await context.close()
  }
}

/**
 * A new page for a run, before it opens the scenario's page.
 *
 * @param context - The run's browser context.
 * @param kind - Timed without the library or with it, or counting with it.
 * @returns The page, on about:blank.
 */
async function newPage(context: BrowserContext, kind: RunKind): Promise<Page> {
  const page = await context.newPage()
  // Without the library, the core's script-tag file is served empty, so the
  // two pages differ in nothing else.
  if (kind === 'without') {
    await page.route(`**${coreFile}`, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    )
  }
  if (kind === 'counting') await page.addInitScript(countCalls, { key: callsKey, file: coreFile })
  return page
}

/**
 * Opens the scenario's page and brings it to where its span starts, for a
 * scenario whose span starts after the page's load event.
 *
 * @param page - The run's page.
 * @param scenario - The scenario.
 * @param library - Whether the run is with the library.
 */
async function arrive(page: Page, scenario: Scenario, library: boolean): Promise<void> {
  await page.goto(scenario.url)
  await scenario.before?.(page, library)
  await expectRunning(page, library)
}

/**
 * Reads the page at the start of the scenario's span, lets the span happen,
 * and reads the page again at its end.
 *
 * @param page - The run's page.
 * @param scenario - The scenario.
 * @param kind - The run's kind. A counting run also reads the core's calls.
 * @returns The readings at the start and at the end of the span.
 */
async function readSpan(page: Page, scenario: Scenario, kind: RunKind): Promise<Span> {
  // For load, the session is opened on about:blank, before the page, and its
  // metrics run on across the navigation, which stays in the same renderer.
  // The others open it on the loaded page.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const read = async (): Promise<Reading> => ({
    metrics: await pageMetrics(cdp),
    ...(kind === 'counting' && { calls: await countedCalls(page) }),
  })
  const start = await read()
  if (scenario.fromNavigation) await page.goto(scenario.url)
  await scenario.during(page)
  return { start, end: await read() }
}

/** Milliseconds of each run, as a list to print. */
const listRuns = (values: readonly number[]) => values.map((value) => value.toFixed(1)).join(', ')

/**
 * A scenario's times in words, for the log and the test's annotations.
 *
 * @param figures - The scenario's row.
 * @returns One sentence.
 */
const timesInWords = (figures: Row) =>
  `CPU, ${figures.scenario}: ${figures.withLibrary.toFixed(2)} ms with the library, ` +
  `${figures.withoutLibrary.toFixed(2)} ms without, difference ${figures.difference.toFixed(2)} ms` +
  ` (limit ${figures.limits.limit}), ` +
  `median of ${figures.runs} runs each.`

/**
 * A scenario's counts in words, for the log and the test's annotations.
 *
 * @param figures - The scenario's row.
 * @returns One sentence.
 */
const countsInWords = (figures: Row) =>
  `Counted, ${figures.scenario}: ${countNames.map((name) => countInWords(figures, name)).join(', ')}.`

/**
 * One count in words, with its ceiling.
 *
 * @param figures - The scenario's row.
 * @param name - The count's name.
 * @returns The count, what it counts and its ceiling, such as "126 hit tests (ceiling 156)".
 */
const countInWords = (figures: Row, name: CountName) =>
  `${figures.counts[name]} ${countKinds[name].words} (ceiling ${figures.limits.ceilings[name]})`

/**
 * The limits a scenario is judged by here: its own on CI's runners, which
 * they were set from, and looser on any other machine (localFactor).
 *
 * @param scenario - The scenario.
 * @returns Its limit and ceilings, as they apply on this machine.
 */
const applied = ({ limits }: Scenario): Limits =>
  onRunner(process.env) ? limits : loosened(limits, localFactor)

for (const scenario of budgetScenarios) {
  test(scenario.name, async ({ browser, baseURL }) => {
    const bench: Bench = { browser, baseURL: baseURL ?? '' }
    const runs = {
      withLibrary: [] as number[],
      withoutLibrary: [] as number[],
      counts: [] as Counts[],
    }
    for (let i = 0; i < scenario.runs; i++) {
      runs.withoutLibrary.push(await cpu(bench, scenario, 'without'))
      runs.withLibrary.push(await cpu(bench, scenario, 'with'))
    }
    for (let i = 0; i < countingRuns; i++) runs.counts.push(await count(bench, scenario))

    const figures = row(scenario.name, runs, applied(scenario))
    const summary = timesInWords(figures)
    const counted = countsInWords(figures)
    console.log(
      `${summary} Runs with the library: ${listRuns(runs.withLibrary)}; without: ${listRuns(runs.withoutLibrary)}. ${counted}`,
    )
    test
      .info()
      .annotations.push(
        { type: 'budget', description: summary },
        { type: 'counts', description: counted },
        { type: rowAnnotation, description: JSON.stringify(figures) },
      )
    expect(exceeded(figures), `${summary} ${counted}`).toEqual([])
  })
}
