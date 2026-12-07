import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Report } from '@kntnt/engagement-metrics'
import { boot } from './boot.js'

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

  it('stops listening when torn down', () => {
    const teardown = boot()
    teardown()
    dispatch({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
    expect(pushed).toEqual([])
  })
})
