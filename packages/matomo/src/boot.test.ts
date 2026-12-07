import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Report } from '@kntnt/engagement-metrics'
import { boot } from './boot.js'
import { takeCaught } from './warn.js'

// The add-on's script-tag file runs boot(). It needs nothing from the
// core's namespace: it listens for the core's DOM events on document
// (docs/api-contracts.md, *DOM events*). The built file is tested in
// Playwright.

type Page = Record<string | symbol, unknown>

const guard = Symbol.for('kntnt-engagement-metrics-matomo')
const metrics = { readingTime: 31, readingRatio: 0.3, scrollDepth: 0.5 }

let warn: ReturnType<typeof spyOn>
let teardowns: (() => void)[] = []
let pushed: unknown[]

/** Runs the script-tag file's code, and undoes it after the test. */
const run = () => teardowns.push(boot())

/** The core emits a report as a DOM event, as it does after its receivers. */
const dispatch = (report: Report | null, type = report?.type ?? 'milestone') =>
  document.dispatchEvent(new CustomEvent(`kntnt-engagement-metrics:${type}`, { detail: report }))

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
  pushed = []
  Object.assign(window, {
    _paq: { push: (...commands: unknown[]) => pushed.push(...commands) },
    Matomo: { initialized: true, getAsyncTrackers: () => [{}] },
  })
  document.title = 'An article'
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  for (const teardown of teardowns) teardown()
  teardowns = []
  warn.mockRestore()
  delete (window as unknown as Page)._paq
  delete (window as unknown as Page).Matomo
  delete (window as unknown as Page)[guard]
})

describe('boot', () => {
  it("sends the core's milestone and summary events to Matomo", () => {
    run()
    dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    dispatch({ type: 'summary', addedReadingTime: 31, metrics })
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
      ['trackEvent', 'Reading', 'read time', 'An article', 31],
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('refuses a second copy of the file, so that no event is sent twice', () => {
    run()
    run()
    dispatch({ type: 'milestone', metric: 'scrollDepth', value: 50, metrics })
    expect(pushed).toEqual([['trackEvent', 'Reading', 'scroll 50%', 'An article']])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('ignores an event that carries no report', () => {
    run()
    dispatch(null, 'milestone')
    dispatch({ type: 'milestone', metric: 'readingRatio', value: 25, metrics })
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 25%', 'An article']])
  })

  it('sends nothing for a detail that is not a report, raises nothing, and warns once', () => {
    const errors: unknown[] = []
    const caught = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', caught)
    run()
    for (const [type, detail] of forgeries) forge(type, detail)
    window.removeEventListener('error', caught)
    expect(pushed).toEqual([])
    expect(errors).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends a report that comes after details that are not', () => {
    run()
    for (const [type, detail] of forgeries) forge(type, detail)
    dispatch({ type: 'summary', addedReadingTime: 12, metrics })
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read time', 'An article', 12]])
  })

  it('sends the values it checked, each read once', () => {
    run()
    let reads = 0
    forge('milestone', {
      type: 'milestone',
      metric: 'readingTime',
      metrics,
      get value() {
        reads++
        return reads === 1 ? 30 : Symbol('later')
      },
    })
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 30s', 'An article']])
  })

  it('sends every report also with a once on Object.prototype', () => {
    // The browser reads the members of a listener's options through the
    // prototype chain, and a once there would remove the listener after its
    // first event.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    try {
      run()
      dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
      dispatch({ type: 'milestone', metric: 'readingTime', value: 30, metrics })
    } finally {
      delete prototype.once
    }
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
    ])
  })

  it('warns once of an error it did not foresee, and raises nothing in the page', () => {
    const errors: unknown[] = []
    const caught = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', caught)
    run()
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
      ['Kntnt Engagement Metrics Matomo add-on: unexpected error:', broken],
    ])
    // Taken here, so that the check after each test, which fails a test
    // whose guard caught an error, passes this one, which expects it.
    expect(takeCaught()).toBe(true)
  })

  it("drops what waits when the core ends the page view, so that a later view's Matomo never gets it", () => {
    delete (window as unknown as Page)._paq
    delete (window as unknown as Page).Matomo
    run()
    document.title = 'A private view'
    dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
    document.dispatchEvent(new Event('kntnt-engagement-metrics:end'))
    expect(warn).toHaveBeenCalledTimes(1)

    // A single-page app shows a view where Matomo loads.
    document.title = 'A public view'
    Object.assign(window, {
      _paq: { push: (...commands: unknown[]) => pushed.push(...commands) },
      Matomo: { initialized: true, getAsyncTrackers: () => [{}] },
    })
    dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'A public view']])
  })

  it('stops listening when torn down', () => {
    const teardown = boot()
    teardown()
    dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
    expect(pushed).toEqual([])
  })
})
