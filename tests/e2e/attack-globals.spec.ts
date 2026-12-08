import { core, matomoEvents, openAttacked } from './attack.js'
import { ga4Events, stubGa4 } from './ga4.js'
import { scrollTo, stubMatomo } from './helpers.js'
import { expect, type Page, test } from './test.js'

// Hostile analytics globals (docs/security.md, *Against whom*, 4): `gtag`,
// `_paq`, `dataLayer`, `Matomo` and Google's tag manager as objects that
// throw, recurse, call back into the library or return hostile values. A
// script that puts them there could stop the measurer anyway, so what
// matters is that the library keeps its promises to the page: it throws
// nothing into it, hangs nothing, warns at most once per problem, and the
// core and the other add-on go on as before.

/** A hostile setup of one analytics tool. The other tool is stubbed as loaded and ready. */
interface Hostile {
  readonly name: string
  /** The add-on whose tool is hostile. */
  readonly tool: 'gtag' | 'matomo'
  /** Defines the hostile globals, as an init script before the library loads. */
  readonly globals: () => void
  /**
   * The setup leads the add-on into itself without end, so the stack
   * overflows. Only that RangeError may reach the page, and only from the
   * setup's own recursion.
   */
  readonly overflows?: boolean
  /** The setup starts a new page view at each report, whose reading time starts from 0. */
  readonly restarts?: boolean
  /** The finding the setup showed before it was fixed, which names its test. */
  readonly finding?: string
}

/** A report as the core's DOM events carry it, for a hostile tool to forge. */
const forged = {
  type: 'milestone',
  metric: 'readingTime',
  value: 1,
  metrics: { readingTime: 1, readingRatio: 0, scrollDepth: 0 },
}

/**
 * The setups. One showed a finding, now fixed:
 *
 * - **A-10:** the Matomo add-on caught what `_paq.push()` throws, but then
 *   quoted it in its warning as `${error}` (push() in
 *   packages/matomo/src/tool.ts). A symbol cannot be turned into a string,
 *   and an object's own toString() may throw, so the warning threw, out of
 *   the catch, through the add-on's listener and into the page, against
 *   the promise that a throwing tracker is caught (docs/api-contracts.md,
 *   *Matomo add-on*). The GA4 add-on quotes the same way, but its
 *   script-tag file's listener catches what the quote throws.
 */
const hostiles: Hostile[] = [
  {
    name: 'gtag throws an error on every call',
    tool: 'gtag',
    globals: () => {
      ;(window as unknown as Record<string, unknown>).gtag = () => {
        throw new Error('hostile gtag')
      }
    },
  },
  {
    name: 'gtag throws a symbol',
    tool: 'gtag',
    globals: () => {
      ;(window as unknown as Record<string, unknown>).gtag = () => {
        throw Symbol('hostile gtag')
      }
    },
  },
  {
    name: 'gtag throws an object whose toString throws',
    tool: 'gtag',
    globals: () => {
      ;(window as unknown as Record<string, unknown>).gtag = () => {
        throw {
          toString() {
            throw new Error('hostile toString')
          },
        }
      }
    },
  },
  {
    name: 'gtag is a proxy that throws on every trap',
    tool: 'gtag',
    globals: () => {
      const trap = () => {
        throw new Error('hostile trap')
      }
      ;(window as unknown as Record<string, unknown>).gtag = new Proxy(() => {}, {
        apply: trap,
        get: trap,
        has: trap,
        ownKeys: trap,
        getPrototypeOf: trap,
      })
    },
  },
  {
    name: 'gtag calls itself without end',
    tool: 'gtag',
    globals: () => {
      const gtag = (...command: unknown[]): unknown => gtag(...command)
      ;(window as unknown as Record<string, unknown>).gtag = gtag
    },
  },
  {
    name: 'gtag dispatches a report back to the add-on, without end',
    tool: 'gtag',
    overflows: true,
    globals: () => {
      const detail = (window as unknown as { forged: unknown }).forged
      ;(window as unknown as Record<string, unknown>).gtag = () =>
        document.dispatchEvent(new CustomEvent('kntnt-engagement-metrics:milestone', { detail }))
    },
  },
  {
    name: 'gtag calls back into the measurer',
    tool: 'gtag',
    globals: () => {
      ;(window as unknown as Record<string, unknown>).gtag = () => {
        const { measurer } = (
          window as unknown as {
            KntntEngagementMetrics: {
              measurer: { getMetrics(): void; inspect(): void; configure(config: object): void }
            }
          }
        ).KntntEngagementMetrics
        measurer.getMetrics()
        measurer.inspect()
        measurer.configure({ readingSpeed: 1100 })
      }
    },
  },
  {
    name: 'no gtag, and a data layer whose push throws',
    tool: 'gtag',
    globals: () => {
      const layer: unknown[] = []
      Object.defineProperty(layer, 'push', {
        get() {
          throw new Error('hostile push')
        },
      })
      ;(window as unknown as Record<string, unknown>).dataLayer = layer
    },
  },
  {
    name: "no gtag, and Google's globals as proxies that throw on every trap",
    tool: 'gtag',
    globals: () => {
      const trap = () => {
        throw new Error('hostile trap')
      }
      const hostile = new Proxy({}, { get: trap, has: trap, ownKeys: trap, getPrototypeOf: trap })
      const page = window as unknown as Record<string, unknown>
      page.dataLayer = []
      page.google_tag_manager = hostile
      page.google_tag_data = hostile
    },
  },
  {
    name: '_paq.push throws an error',
    tool: 'matomo',
    globals: () => {
      const page = window as unknown as Record<string, unknown>
      page._paq = {
        push() {
          throw new Error('hostile push')
        },
      }
      page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
    },
  },
  {
    name: '_paq.push throws a symbol',
    tool: 'matomo',
    finding: 'A-10',
    globals: () => {
      const page = window as unknown as Record<string, unknown>
      page._paq = {
        push() {
          throw Symbol('hostile push')
        },
      }
      page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
    },
  },
  {
    name: '_paq.push throws an object whose toString throws',
    tool: 'matomo',
    finding: 'A-10',
    globals: () => {
      const page = window as unknown as Record<string, unknown>
      page._paq = {
        push() {
          throw {
            toString() {
              throw new Error('hostile toString')
            },
          }
        },
      }
      page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
    },
  },
  {
    name: '_paq and Matomo are proxies that throw on every trap',
    tool: 'matomo',
    globals: () => {
      const trap = () => {
        throw new Error('hostile trap')
      }
      const hostile = new Proxy(() => {}, {
        apply: trap,
        get: trap,
        has: trap,
        ownKeys: trap,
        getPrototypeOf: trap,
      })
      const page = window as unknown as Record<string, unknown>
      page._paq = hostile
      page.Matomo = hostile
    },
  },
  {
    name: "Matomo's initialized and its trackers' length throw",
    tool: 'matomo',
    globals: () => {
      const page = window as unknown as Record<string, unknown>
      page._paq = { push() {} }
      page.Matomo = {
        get initialized() {
          throw new Error('hostile initialized')
        },
        getAsyncTrackers: () => ({
          get length() {
            throw new Error('hostile length')
          },
        }),
      }
    },
  },
  {
    name: '_paq.push dispatches a report back to the add-on, without end',
    tool: 'matomo',
    overflows: true,
    globals: () => {
      const detail = (window as unknown as { forged: unknown }).forged
      const page = window as unknown as Record<string, unknown>
      page._paq = {
        push: () =>
          document.dispatchEvent(new CustomEvent('kntnt-engagement-metrics:milestone', { detail })),
      }
      page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
    },
  },
  {
    name: 'Matomo stops and starts the measurer when asked for its trackers',
    tool: 'matomo',
    restarts: true,
    globals: () => {
      const page = window as unknown as Record<string, unknown>
      page._paq = { push() {} }
      page.Matomo = {
        initialized: true,
        getAsyncTrackers: () => {
          const { measurer } = (
            window as unknown as {
              KntntEngagementMetrics: { measurer: { stop(): void; start(): void } }
            }
          ).KntntEngagementMetrics
          measurer.stop()
          measurer.start()
          return [{}]
        },
      }
    },
  },
]

/** The add-ons' and the core's warnings, which start with the library's name. */
const libraryWarnings = (warnings: string[]) =>
  warnings.filter((warning) => warning.startsWith('Kntnt Engagement Metrics'))

/** Reads, scrolls to the end and reads on, so that many reports are sent. */
async function readThrough(page: Page): Promise<void> {
  await page.clock.runFor(10_500)
  // The scroll event comes with the next frame, which may come after the
  // clock has run, so the scroll waits for it.
  await scrollTo(page, Infinity)
  await page.clock.runFor(30_000)
}

for (const { name, tool, globals, overflows, restarts, finding } of hostiles) {
  test(`${finding ? `${finding}: ` : ''}${name}`, async ({ page }) => {
    await page.addInitScript((report) => {
      ;(window as unknown as { forged: unknown }).forged = report
    }, forged)
    // The other tool is loaded and ready, as on any page with both.
    if (tool === 'gtag') await stubMatomo(page)
    else await stubGa4(page, 'gtag')
    await page.addInitScript(globals)
    const trouble = await openAttacked(page, { analytics: false })
    await readThrough(page)

    const { running, readingTime } = await core(page)
    expect(running).toBe(true)
    // A tool that restarts the measurer starts a new page view each time the
    // add-on asks for its trackers, which it does at each report. Its reading
    // time starts again from 0 then, so it ends anywhere below the reporting
    // threshold: all the test can ask is that it measures on.
    if (restarts) expect(readingTime).toBeGreaterThan(0)
    else expect(readingTime).toBeGreaterThanOrEqual(10)
    const other =
      tool === 'gtag'
        ? (await matomoEvents(page)).map((command) => String(command[2]))
        : (await ga4Events(page)).map((event) => event.name)
    // The other add-on goes on sending, as without the hostile tool. But a
    // tool that restarts the measurer ends the page view of each report
    // while the report's event is dispatched, in the Matomo add-on's
    // listener. The GA4 add-on's listener comes after it, and could hear the
    // report only after the end of its page view, so the core keeps it from
    // it (docs/algorithm.md, *The end of a page view*).
    if (restarts) expect(other).toEqual([])
    else expect(other.length).toBeGreaterThan(3)
    const errors = overflows
      ? trouble.errors.filter((error) => !error.startsWith('RangeError: Maximum call stack'))
      : trouble.errors
    expect(errors).toEqual([])
    // One warning per problem, not one per report.
    expect(libraryWarnings(trouble.warnings).length).toBeLessThanOrEqual(1)
  })
}

// A-10 in the core: a receiver registered with subscribe() that throws is
// caught, but the core quoted what it threw in its warning as `${error}`
// (createEmitter() in packages/core/src/reporting.ts). A symbol made the
// warning throw, out of the catch: the report's DOM event was never
// dispatched, the milestones after it in the same settle were lost, and the
// error reached the page, against the promise that a receiver that throws
// affects neither other receivers nor the measurement
// (docs/api-contracts.md, *Measurer*, subscribe()).
test('A-10: a receiver that throws a symbol affects nothing else', async ({ page }) => {
  const trouble = await openAttacked(page)
  await page.evaluate(() => {
    const { measurer } = (
      window as unknown as {
        KntntEngagementMetrics: { measurer: { subscribe(receiver: () => void): void } }
      }
    ).KntntEngagementMetrics
    measurer.subscribe(() => {
      throw Symbol('hostile receiver')
    })
  })
  await readThrough(page)
  // The add-ons' script-tag files take the reports from the DOM events. The
  // threshold's settle emits `read 10s` and `scroll 25%`, which the warning
  // lost, and the scroll to the end `scroll 100%`. The article's last screen
  // holds about 10 s of text, so `read 30s` is never reached.
  const sent = (await matomoEvents(page)).map((command) => String(command[2]))
  expect(sent).toEqual(expect.arrayContaining(['read 10s', 'scroll 25%', 'scroll 100%']))
  expect(trouble.errors).toEqual([])
  expect(libraryWarnings(trouble.warnings).length).toBe(1)
})
