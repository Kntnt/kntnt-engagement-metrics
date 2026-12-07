import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { Metrics, Report } from '@kntnt/engagement-metrics'
import { boot } from './boot.js'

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

  it('sends to the IDs in data-measurement-id, separated by spaces', () => {
    run(script({ 'data-measurement-id': ' G-AAA111   G-BBB222 ' }))
    dispatch({ type: 'milestone', metric: 'scrollDepth', value: 50, metrics })
    expect(gtag.mock.calls).toEqual([
      ['event', 'scroll_50pct', { ...params, send_to: ['G-AAA111', 'G-BBB222'] }],
    ])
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
})
