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
/** The core ends the page view, as stop() and reset() do. */
const ended = () => document.dispatchEvent(new Event('kntnt-engagement-metrics:end'))

/** The names of the document's properties that clobber() has put markup in place of. */
const clobbered = ['addEventListener', 'visibilityState']

/**
 * Markup named after properties of the document, as a form named
 * addEventListener takes the place of the document's method in a browser
 * (DOM clobbering). jsdom has no such names, so the forms are put on the
 * document as its own properties, where a browser shows them.
 */
const clobber = () => {
  for (const name of clobbered) {
    const form = document.createElement('form')
    form.setAttribute('name', name)
    Object.defineProperty(document, name, { configurable: true, value: form })
  }
}

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  visibility = 'visible'
  // On the prototype, where the add-on reads it. The preload puts jsdom's
  // own back after each test.
  Object.defineProperty(Document.prototype, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  })
})

afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  warn.mockRestore()
  for (const name of clobbered) delete (document as unknown as Page)[name]
  delete page.gtag
  delete page.google_tag_manager
})

/**
 * Runs `run` as in a browser without Object.hasOwn, which is younger than
 * the APIs the core needs to start. Such a browser never measures, but it
 * parses the ESM entries and runs what a site's own script asks for. jsdom
 * calls Object.hasOwn itself, so it is hidden from every reader but jsdom.
 */
const withoutHasOwn = (run: () => void) => {
  const saved = Object.getOwnPropertyDescriptor(Object, 'hasOwn') as PropertyDescriptor
  Object.defineProperty(Object, 'hasOwn', {
    configurable: true,
    get() {
      // The stack's first line is the error's, then this getter's frame,
      // then the reader's.
      const reader = new Error().stack?.split('\n')[2] ?? ''
      return reader.includes('/node_modules/') ? saved.value : undefined
    },
  })
  try {
    run()
  } finally {
    Object.defineProperty(Object, 'hasOwn', saved)
  }
}

describe('registerGtag', () => {
  it('registers, holds and sends on a page with forms named addEventListener and visibilityState', () => {
    clobber()
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    expect(() => register(measurer, { measurementIds: ['G-AAA111'] })).not.toThrow()
    // The report waits for the ID, and goes when the page is hidden once it
    // is loaded: the add-on hears the hide and reads the visibility.
    emit(read10s)
    expect(gtag).not.toHaveBeenCalled()
    load('G-AAA111')
    setVisibility('hidden')
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    const sentTo = { send_to: ['G-AAA111'] }
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_10s', { ...params, ...sentTo }],
      ['event', 'read_time', { read_seconds: 12, ...params, ...sentTo }],
    ])
  })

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

  it("drops what waits when the core ends the page view before one of its IDs loads, so that a later view's GA4 never gets it", () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    ended()
    expect(warn).toHaveBeenCalledTimes(1)

    // A single-page app shows a view where the ID loads.
    load('G-AAA111')
    emit({ type: 'summary', addedReadingTime: 12, metrics })
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_time'])
  })

  it('sends what waits when the core ends the page view with one of its IDs loaded, and does not warn', () => {
    const gtag = mock()
    page.gtag = gtag
    const { measurer, emit } = fakeMeasurer()
    register(measurer, { measurementIds: ['G-AAA111'] })
    emit(read10s)
    load('G-AAA111')
    ended()
    expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-AAA111'] }]])
    expect(warn).not.toHaveBeenCalled()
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

  it('warns about a list of measurement IDs with a hole, whatever a prototype holds there, and finds them instead', () => {
    // A plain hole would put undefined in send_to. The list's own
    // prototype, Array.prototype or Object.prototype may have an ID at the
    // hole's index, as a script or a prototype pollution bug could put
    // there, which the site never gave.
    const fillers: ((list: unknown[]) => () => void)[] = [
      () => () => {},
      (list) => {
        const prototype = Object.create(Array.prototype)
        prototype[1] = 'G-ATTACKER'
        Object.setPrototypeOf(list, prototype)
        return () => {}
      },
      () => {
        const prototype = Array.prototype as unknown as Record<number, unknown>
        prototype[1] = 'G-ATTACKER'
        return () => delete prototype[1]
      },
      () => {
        const prototype = Object.prototype as Record<number, unknown>
        prototype[1] = 'G-ATTACKER'
        return () => delete prototype[1]
      },
    ]
    for (const fill of fillers) {
      warn.mockClear()
      const gtag = mock()
      Object.assign(page, { gtag, google_tag_manager: { 'G-CCC333': {} } })
      // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested.
      const measurementIds = ['G-AAA111', , 'G-BBB222']
      const clean = fill(measurementIds)
      try {
        const { measurer, emit } = fakeMeasurer()
        register(measurer, { measurementIds: measurementIds as string[] })
        emit(read10s)
      } finally {
        clean()
      }
      expect(gtag.mock.calls).toEqual([['event', 'read_10s', { ...params, send_to: ['G-CCC333'] }]])
      expect(warn).toHaveBeenCalledTimes(1)
    }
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

  it('registers with options, raising nothing, without Object.hasOwn', () => {
    withoutHasOwn(() => {
      const { measurer } = fakeMeasurer()
      expect(() => registerGtag(measurer, { measurementIds: ['G-AAA111'] })()).not.toThrow()
    })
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
