import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { Measurer, Metrics, Report } from '@kntnt/engagement-metrics'
import { type GtagOptions, registerGtag } from './index.js'

// The ESM entry, with a measurer that emits the reports the test gives it.

type Page = Record<string, unknown>
const page = window as unknown as Page

const metrics: Metrics = { readingTime: 12.5, readingRatio: 0.1, scrollDepth: 0.5 }

/** A measurer with only subscribe(), and a way to emit a report to its receivers. */
function fakeMeasurer() {
  const receivers = new Set<(report: Report) => void>()
  const measurer = {
    subscribe(receiver: (report: Report) => void) {
      receivers.add(receiver)
      return () => {
        receivers.delete(receiver)
      }
    },
  } as unknown as Measurer
  const emit = (report: Report) => {
    for (const receiver of receivers) receiver(report)
  }
  return { measurer, emit }
}

const read10s: Report = { type: 'milestone', metric: 'readingTime', value: 10, metrics }
const params = { reading_time: 12, reading_ratio: 10, scroll_depth: 50 }

let warn: ReturnType<typeof spyOn>
let stops: (() => void)[] = []

/** Registers the add-on, and stops it after the test. */
const register = (measurer: Measurer, options?: GtagOptions) => {
  const stop = registerGtag(measurer, options)
  stops.push(stop)
  return stop
}

/** The page loads these G- IDs, as Google's tag registers them. */
const load = (...ids: string[]) => {
  page.google_tag_manager = Object.fromEntries(ids.map((id) => [id, {}]))
}

let visibility: DocumentVisibilityState = 'visible'
/** The page is hidden or shown. */
const setVisibility = (state: DocumentVisibilityState) => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

/** The page is left, or, with `persisted`, put in the back/forward cache. */
const pagehide = (persisted = false) =>
  window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted }))

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  warn.mockRestore()
  delete (document as unknown as Page).visibilityState
  delete page.gtag
  delete page.google_tag_manager
})

describe('registerGtag', () => {
  it("sends the measurer's reports to GA4", () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(read10s)
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_10s', params],
      ['event', 'read_time', { read_seconds: 12, ...params }],
    ])
  })

  it('sends to the measurement IDs of its options that the page has loaded', () => {
    const gtag = mock()
    page.gtag = gtag
    load('G-AAA111', 'G-CCC333')
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111', 'G-EEE555'] })
    emit(read10s)
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-AAA111'] }]])
  })

  it('holds the reports until the page has loaded one of its IDs, and sends them when it is hidden', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    setVisibility('hidden')
    expect(gtag).not.toHaveBeenCalled()
    setVisibility('visible')
    load('G-AAA111')
    setVisibility('hidden')
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-AAA111'] }]])
  })

  it('hears every hide and every pagehide also with a once on Object.prototype', () => {
    // The browser reads the members of a listener's options through the
    // prototype chain when the listener is added, and a once there would
    // remove it after its first event.
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    try {
      register(measurer, { measurementIds: ['G-AAA111'] })
    } finally {
      delete prototype.once
    }
    emit(read10s)
    setVisibility('hidden')
    setVisibility('visible')
    load('G-AAA111')
    setVisibility('hidden')
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_10s'])
    delete page.google_tag_manager
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    pagehide(true)
    pagehide()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('keeps what waits when the page is put in the back/forward cache', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    pagehide(true)
    load('G-AAA111')
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_10s', 'read_time'])
    expect(warn).not.toHaveBeenCalled()
  })

  it('drops what waits, with one warning, when the page is left before one of its IDs loads', () => {
    const gtag = mock()
    page.gtag = gtag
    load('G-CCC333')
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    pagehide()
    expect(gtag).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('drops what waits, with one warning, when it is stopped', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    const stop = register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    stop()
    load('G-AAA111')
    setVisibility('hidden')
    expect(gtag).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns about measurement IDs that are not a list of strings, and finds them instead', () => {
    const gtag = mock()
    Object.assign(page, { gtag, google_tag_manager: { 'G-CCC333': {} } })
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: 'G-AAA111' as unknown as string[] })
    emit(read10s)
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-CCC333'] }]])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('takes no measurement IDs from Object.prototype, with or without options', () => {
    const gtag = mock()
    page.gtag = gtag
    const prototype = Object.prototype as Record<string, unknown>
    prototype.measurementIds = ['G-ATTACKER']
    try {
      const { measurer, emit } = fakeMeasurer()
      register(measurer)
      register(measurer, {})
      emit(read10s)
    } finally {
      delete prototype.measurementIds
    }
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_10s', params],
      ['event', 'read_10s', params],
    ])
  })

  it('returns a function that stops it', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    const stop = register(measurer)
    stop()
    emit(read10s)
    expect(gtag).not.toHaveBeenCalled()
  })
})
