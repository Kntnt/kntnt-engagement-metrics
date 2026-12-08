import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { Metrics, Report } from '@kntnt/engagement-metrics'
import { boot } from './boot.js'
import { takeCaught } from './warn.js'

// The add-on's script-tag file runs boot(document.currentScript), and then
// hears the core's reports as DOM events on document. The built file is
// tested in Playwright.

type Page = Record<string | symbol, unknown>
const page = window as unknown as Page
const guard = Symbol.for('kntnt-engagement-metrics-gtag')

const metrics: Metrics = { readingTime: 30.2, readingRatio: 0.33, scrollDepth: 0.5 }
const params = { reading_time: 30, reading_ratio: 33, scroll_depth: 50 }

let gtag: ReturnType<typeof mock>
let warn: ReturnType<typeof spyOn>
let teardowns: (() => void)[] = []

/** A script tag with these attributes, as document.currentScript gives it. */
const script = (attributes: Record<string, string> = {}) => {
  const tag = document.createElement('script')
  for (const [name, value] of Object.entries(attributes)) tag.setAttribute(name, value)
  return tag
}

/** Runs the script-tag file's code for `tag`, and undoes it after the test. */
const run = (tag: HTMLScriptElement | null) => teardowns.push(boot(tag))

/** Dispatches a report as the core does: on document, after its receivers. */
const dispatch = (report: unknown) =>
  document.dispatchEvent(
    new CustomEvent(`kntnt-engagement-metrics:${(report as Report).type}`, { detail: report }),
  )

/** Another script dispatches one of the core's events, with any detail. */
const forge = (type: string, detail: unknown) =>
  document.dispatchEvent(new CustomEvent(`kntnt-engagement-metrics:${type}`, { detail }))

/**
 * Details that are not reports as docs/api-contracts.md gives them, each
 * with the kind of event it comes in.
 */
const forgeries: [string, unknown][] = [
  ['summary', { type: 'summary', addedReadingTime: '<b>12</b>', metrics }],
  ['summary', { type: 'summary', addedReadingTime: { valueOf: () => 12 }, metrics }],
  ['summary', { type: 'summary', addedReadingTime: 1.5, metrics }],
  ['summary', { type: 'summary', addedReadingTime: 0, metrics }],
  ['summary', { type: 'summary', addedReadingTime: -86400, metrics }],
  ['summary', { type: 'summary', addedReadingTime: 1e308, metrics }],
  ['summary', { type: 'summary', addedReadingTime: 12 }],
  ['summary', { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, readingTime: NaN } }],
  ['summary', { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, scrollDepth: '1' } }],
  // Shares outside 0–1, and a negative reading time, which the core never
  // reports. A share of 1e307 is finite, but infinite once in percent.
  [
    'summary',
    { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, readingRatio: 1e307 } },
  ],
  [
    'summary',
    { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, scrollDepth: -1e307 } },
  ],
  [
    'summary',
    { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, readingRatio: 1.01 } },
  ],
  [
    'summary',
    { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, scrollDepth: -0.01 } },
  ],
  ['summary', { type: 'summary', addedReadingTime: 12, metrics: { ...metrics, readingTime: -1 } }],
  ['milestone', { type: 'milestone', metric: 'readingTime', value: '<script>x</script>', metrics }],
  ['milestone', { type: 'milestone', metric: 'readingTime', value: Symbol('30'), metrics }],
  ['milestone', { type: 'milestone', metric: 'readingTime', value: Infinity, metrics }],
  ['milestone', { type: 'milestone', metric: 'readingRatio', value: 101, metrics }],
  ['milestone', { type: 'milestone', metric: 'scrollDepth', value: 1e6, metrics }],
  ['milestone', { type: 'milestone', metric: 'readTime', value: 30, metrics }],
  ['milestone', { type: 'milestone', metric: 'readingTime', value: 30 }],
  ['milestone', { type: 'Milestone', metric: 'readingTime', value: 30, metrics }],
  // GA4 sent one without a type as a summary.
  ['summary', { addedReadingTime: 12, metrics }],
  // A report of the other kind than its event's.
  ['milestone', { type: 'summary', addedReadingTime: 12, metrics }],
  ['summary', { type: 'milestone', metric: 'readingTime', value: 30, metrics }],
  ['summary', null],
  ['milestone', 'read 30s'],
  [
    'milestone',
    new Proxy(
      {},
      {
        get() {
          throw new Error('hostile detail')
        },
      },
    ),
  ],
]

beforeEach(() => {
  gtag = mock()
  page.gtag = gtag
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  for (const teardown of teardowns) teardown()
  teardowns = []
  warn.mockRestore()
  delete page.gtag
  delete page[guard]
})

describe('boot', () => {
  it("sends the core's milestone and summary events to GA4", () => {
    run(script())
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    dispatch({ type: 'summary', addedReadingTime: 30, metrics })
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', params],
      ['event', 'read_time', { read_seconds: 30, ...params }],
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('sends to the IDs in data-measurement-id, separated by spaces, that the page has loaded', () => {
    page.google_tag_manager = { 'G-AAA111': {}, 'G-BBB222': {} }
    run(script({ 'data-measurement-id': ' G-AAA111   G-CCC333 G-BBB222 ' }))
    dispatch({ type: 'milestone', metric: 'scrollDepth', value: 50, metrics })
    delete page.google_tag_manager
    expect(gtag.mock.calls).toEqual([
      ['event', 'scroll_50pct', { ...params, send_to: ['G-AAA111', 'G-BBB222'] }],
    ])
  })

  it('holds the reports until the page loads an ID in data-measurement-id, and drops them if it never does', () => {
    run(script({ 'data-measurement-id': 'G-AAA111' }))
    dispatch({ type: 'milestone', metric: 'scrollDepth', value: 50, metrics })
    expect(gtag).not.toHaveBeenCalled()
    page.google_tag_manager = { 'G-AAA111': {} }
    dispatch({ type: 'summary', addedReadingTime: 30, metrics })
    delete page.google_tag_manager
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted: false }))
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['scroll_50pct', 'read_time'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("drops what waits when the core ends the page view, so that a later view's GA4 never gets it", () => {
    run(script({ 'data-measurement-id': 'G-AAA111' }))
    dispatch({ type: 'milestone', metric: 'scrollDepth', value: 50, metrics })
    document.dispatchEvent(new Event('kntnt-engagement-metrics:end'))
    expect(warn).toHaveBeenCalledTimes(1)

    // A single-page app shows a view where the ID loads.
    page.google_tag_manager = { 'G-AAA111': {} }
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    delete page.google_tag_manager
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_30s'])
  })

  it('finds the IDs on the page when data-measurement-id is empty', () => {
    page.google_tag_manager = { 'G-CCC333': {} }
    run(script({ 'data-measurement-id': '' }))
    dispatch({ type: 'milestone', metric: 'readingRatio', value: 25, metrics })
    delete page.google_tag_manager
    expect(gtag.mock.calls).toEqual([['event', 'read_25pct', { ...params, send_to: ['G-CCC333'] }]])
  })

  it('refuses a second copy, with one warning, so that each report is sent once', () => {
    run(script())
    run(script({ 'data-measurement-id': 'G-AAA111' }))
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', params]])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('works without its script tag, as when loaded as a module', () => {
    run(null)
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    expect(gtag).toHaveBeenCalledTimes(1)
  })

  it('takes no measurement ID from Object.prototype, where the tag has none', () => {
    // A dataset gives the prototype's property for a name the tag does not
    // have, as a prototype pollution bug elsewhere on the page can set it.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.measurementId = 'G-ATTACKER'
    try {
      run(script())
      dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    } finally {
      delete prototype.measurementId
    }
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', params]])
  })

  it('sends nothing for a detail that is not a report, raises nothing, and warns once', () => {
    const errors: unknown[] = []
    const caught = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', caught)
    run(script())
    for (const [type, detail] of forgeries) forge(type, detail)
    window.removeEventListener('error', caught)
    expect(gtag).not.toHaveBeenCalled()
    expect(errors).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends a report that comes after details that are not', () => {
    run(script())
    for (const [type, detail] of forgeries) forge(type, detail)
    dispatch({ type: 'summary', addedReadingTime: 12, metrics })
    expect(gtag.mock.calls).toEqual([['event', 'read_time', { read_seconds: 12, ...params }]])
  })

  it('sends the values it checked, each read once', () => {
    run(script())
    let reads = 0
    forge('milestone', {
      type: 'milestone',
      metric: 'readingTime',
      metrics,
      get value() {
        reads++
        return reads === 1 ? 30 : 'later'
      },
    })
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', params]])
  })

  it('sends every report also with a once on Object.prototype', () => {
    // The browser reads the members of a listener's options through the
    // prototype chain, and a once there would remove the listener after its
    // first event.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    try {
      run(script())
      dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
      dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
      dispatch({ type: 'summary', addedReadingTime: 30, metrics })
      dispatch({ type: 'summary', addedReadingTime: 5, metrics })
    } finally {
      delete prototype.once
    }
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual([
      'read_10s',
      'read_30s',
      'read_time',
      'read_time',
    ])
  })

  it('raises nothing in the page for an event that carries no report', () => {
    const errors: unknown[] = []
    const caught = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', caught)
    run(script())
    dispatch({ type: 'milestone' })
    document.dispatchEvent(new CustomEvent('kntnt-engagement-metrics:summary'))
    window.removeEventListener('error', caught)
    expect(errors).toEqual([])
    expect(gtag).not.toHaveBeenCalled()
  })

  it('warns once of an error it did not foresee, and raises nothing in the page', () => {
    const errors: unknown[] = []
    const caught = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', caught)
    run(script())
    // An event without a report, whose type throws when it is read, as the
    // add-on reads it to name the event in its warning. It stands for any
    // error that the add-on did not foresee.
    const broken = new Error('a type that cannot be read')
    for (let i = 0; i < 2; i++) {
      const event = new CustomEvent('kntnt-engagement-metrics:milestone', { detail: null })
      Object.defineProperty(event, 'type', {
        get() {
          throw broken
        },
      })
      document.dispatchEvent(event)
    }
    window.removeEventListener('error', caught)
    expect(errors).toEqual([])
    expect(warn.mock.calls).toEqual([
      ['Kntnt Engagement Metrics GA4 add-on: unexpected error:', broken],
    ])
    // Taken here, so that the check after each test, which fails a test
    // whose guard caught an error, passes this one, which expects it.
    expect(takeCaught()).toBe(true)
  })
})
