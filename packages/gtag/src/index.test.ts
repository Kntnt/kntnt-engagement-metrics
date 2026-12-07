import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { Measurer, Metrics, Report } from '@kntnt/engagement-metrics'
import { registerGtag } from './index.js'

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

afterEach(() => {
  delete page.gtag
  delete page.google_tag_manager
})

describe('registerGtag', () => {
  it("sends the measurer's reports to GA4", () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    registerGtag(measurer)
    emit(read10s)
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_10s', params],
      ['event', 'read_time', { read_seconds: 12, ...params }],
    ])
  })

  it('sends to the measurement IDs of its options', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    registerGtag(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-AAA111'] }]])
  })

  it('warns about measurement IDs that are not a list of strings, and finds them instead', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const gtag = mock()
    Object.assign(page, { gtag, google_tag_manager: { 'G-CCC333': {} } })
    const { measurer, emit } = fakeMeasurer()
    registerGtag(measurer, { measurementIds: 'G-AAA111' as unknown as string[] })
    emit(read10s)
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-CCC333'] }]])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('takes no measurement IDs from Object.prototype, with or without options', () => {
    const gtag = mock()
    page.gtag = gtag
    const prototype = Object.prototype as Record<string, unknown>
    prototype.measurementIds = ['G-ATTACKER']
    try {
      const { measurer, emit } = fakeMeasurer()
      registerGtag(measurer)
      registerGtag(measurer, {})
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
    const stop = registerGtag(measurer)
    stop()
    emit(read10s)
    expect(gtag).not.toHaveBeenCalled()
  })
})
