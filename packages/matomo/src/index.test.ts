import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Measurer, Report } from '@kntnt/engagement-metrics'
import { registerMatomo } from './index.js'

// registerMatomo() with a measurer that emits reports by hand, and Matomo
// stubbed on the page (docs/api-contracts.md, *Matomo add-on*; ADR-0011).

type Page = Record<string, unknown>

const metrics = { readingTime: 12, readingRatio: 0.3, scrollDepth: 0.5 }
const readTime = (value: number): Report => ({
  type: 'milestone',
  metric: 'readingTime',
  value,
  metrics,
})
const scrolled = (value: number): Report => ({
  type: 'milestone',
  metric: 'scrollDepth',
  value,
  metrics,
})
const summary = (addedReadingTime: number): Report => ({
  type: 'summary',
  addedReadingTime,
  metrics,
})

/** A measurer that emits the reports a test gives it. */
const fakeMeasurer = () => {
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

let warn: ReturnType<typeof spyOn>
let stops: (() => void)[] = []
/** The snippet's `_paq` array: the add-on must never push to it. */
let snippet: unknown[]
/** What reached Matomo through `_paq` once it was ready. */
let pushed: unknown[]

/** Registers the add-on, and unregisters it after the test. */
const register = (measurer: Measurer) => {
  const stop = registerMatomo(measurer)
  stops.push(stop)
  return stop
}

/** Matomo finishes loading: it replaces `_paq` and has an async tracker. */
const matomoReady = () =>
  Object.assign(window, {
    _paq: { push: (...commands: unknown[]) => pushed.push(...commands) },
    Matomo: { initialized: true, getAsyncTrackers: () => [{}] },
  })

let visibility: DocumentVisibilityState = 'visible'
const setVisibility = (state: DocumentVisibilityState) => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}
/**
 * The page is left, or, with `persisted`, put in the back/forward cache,
 * from which it may come back with its page view going on.
 */
const pagehide = (persisted = false) =>
  window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted }))
/** The core ends the page view, as stop() and reset() do. */
const ended = () => document.dispatchEvent(new Event('kntnt-engagement-metrics:end'))

beforeEach(() => {
  pushed = []
  snippet = [['trackPageView']]
  Object.assign(window, { _paq: snippet })
  visibility = 'visible'
  // On the prototype, where the add-on reads it. test-preload.ts puts jsdom's back.
  Object.defineProperty(Document.prototype, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  })
  document.title = 'An article'
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  warn.mockRestore()
  delete (window as unknown as Page)._paq
  delete (window as unknown as Page).Matomo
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

describe('registerMatomo', () => {
  it('pushes each report to a ready Matomo as it arrives', () => {
    matomoReady()
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
    emit(summary(14))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'read time', 'An article', 14],
    ])
  })

  it('pushes nothing before Matomo is ready, then everything in order with a later report', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    emit(scrolled(25))
    expect(snippet).toEqual([['trackPageView']])

    matomoReady()
    expect(pushed).toEqual([])
    emit(readTime(30))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'scroll 25%', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('checks that Matomo is ready before each push, and leaves the rest waiting when it is not', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    emit(scrolled(25))
    // A tracker that is no longer ready once it has taken a command, and
    // puts a new queue in the place of _paq, as a script on the page could.
    const replacement: unknown[] = []
    matomoReady()
    Object.assign(window, {
      _paq: {
        push: (...commands: unknown[]) => {
          pushed.push(...commands)
          Object.assign(window, {
            _paq: replacement,
            Matomo: { initialized: false, getAsyncTrackers: () => [{}] },
          })
        },
      },
    })
    emit(readTime(30))
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
    expect(replacement).toEqual([])
    // Ready again, Matomo gets the rest, in order, with the next report.
    matomoReady()
    emit(scrolled(50))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'scroll 25%', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
      ['trackEvent', 'Reading', 'scroll 50%', 'An article'],
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('pushes no more than waited when it began, also when each push sends a report back', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    // A tracker that, on each push, is not ready while it sends a report
    // back, and then is ready again, as a script on the page could make it.
    // Asked before each push, an unbounded flush would push for ever: the
    // cap only ends the test if it does.
    let pushes = 0
    matomoReady()
    Object.assign(window, {
      _paq: {
        push: (...commands: unknown[]) => {
          if (++pushes > 100) throw new Error('pushed for ever')
          pushed.push(...commands)
          const matomo = (window as unknown as Page).Matomo as { initialized: boolean }
          matomo.initialized = false
          emit(scrolled(pushes))
          matomo.initialized = true
        },
      },
    })
    emit(readTime(10))
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
    // The report sent back waits for the next report, which pushes it.
    emit(readTime(30))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'scroll 1%', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
    ])
  })

  it('sends the rest of what waits when Matomo throws something that is not an error', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    emit(scrolled(25))
    emit(scrolled(50))
    matomoReady()
    // The first push throws a value that cannot be turned into a string.
    let first = true
    const push = (...commands: unknown[]) => {
      if (first) {
        first = false
        throw Symbol('broken')
      }
      pushed.push(...commands)
    }
    Object.assign(window, { _paq: { push } })
    expect(() => emit(readTime(30))).not.toThrow()
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'scroll 25%', 'An article'],
      ['trackEvent', 'Reading', 'scroll 50%', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
    ])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends what waits at a later hide also with a once on Object.prototype', () => {
    // A once there, which the browser reads for a listener whose options
    // leave it out, would remove the listener after the first hide.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    try {
      const { measurer, emit } = fakeMeasurer()
      register(measurer)
      emit(readTime(10))
      setVisibility('hidden')
      setVisibility('visible')
      matomoReady()
      setVisibility('hidden')
    } finally {
      delete prototype.once
    }
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
  })

  it('sends what waits when the page is hidden, once Matomo is ready', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    setVisibility('hidden')
    expect(snippet).toEqual([['trackPageView']])

    setVisibility('visible')
    matomoReady()
    setVisibility('hidden')
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
  })

  it('names each event after the title the page had when the report came', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    document.title = 'The next view'
    matomoReady()
    emit(readTime(30))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'The next view'],
    ])
  })

  it('drops what waits when the page is left without Matomo, with one warning', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    emit(summary(11))
    pagehide()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('Matomo')

    // Reports that come all the same wait again. Matomo still is not
    // there, but the problem has been told once.
    emit(summary(3))
    pagehide()
    expect(warn).toHaveBeenCalledTimes(1)

    // Matomo comes at last: only what came after the drop is sent.
    matomoReady()
    emit(readTime(30))
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 30s', 'An article']])
  })

  it('keeps what waits when the page goes into the back/forward cache', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    // The page may come back, so its page view has not ended.
    pagehide(true)
    expect(warn).not.toHaveBeenCalled()

    matomoReady()
    emit(readTime(30))
    expect(pushed).toEqual([
      ['trackEvent', 'Reading', 'read 10s', 'An article'],
      ['trackEvent', 'Reading', 'read 30s', 'An article'],
    ])
  })

  it('sends what waits when the page goes into the back/forward cache with Matomo ready', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    matomoReady()
    pagehide(true)
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
  })

  it('sends what waits when the page is left with Matomo ready, and does not warn', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    matomoReady()
    pagehide()
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
    expect(warn).not.toHaveBeenCalled()
  })

  it("drops what waits when the core ends the page view without Matomo, so that a later view's Matomo never gets it", () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    document.title = 'A private view'
    emit(readTime(10))
    emit(summary(11))
    ended()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('Matomo was not ready')

    // A single-page app shows a view where Matomo loads.
    document.title = 'A public view'
    matomoReady()
    emit(readTime(10))
    setVisibility('hidden')
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'A public view']])
  })

  it('sends what waits when the core ends the page view with Matomo ready, and does not warn', () => {
    const { measurer, emit } = fakeMeasurer()
    register(measurer)
    emit(readTime(10))
    matomoReady()
    ended()
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])
    expect(warn).not.toHaveBeenCalled()
  })

  it('hears the end of a page view through the prototype', () => {
    // jsdom does not let a form named addEventListener shadow the document's
    // method, as a browser does, so an own property stands in for it.
    Object.defineProperty(document, 'addEventListener', {
      configurable: true,
      value: () => {
        throw new Error('a form in the place of addEventListener')
      },
    })
    const { measurer, emit } = fakeMeasurer()
    try {
      register(measurer)
    } finally {
      delete (document as { addEventListener?: unknown }).addEventListener
    }
    emit(readTime(10))
    ended()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('Matomo was not ready')
  })

  it('warns about nothing when nothing waits', () => {
    const { measurer } = fakeMeasurer()
    register(measurer)
    pagehide()
    ended()
    expect(warn).not.toHaveBeenCalled()
  })

  it('registers, raising nothing, without Object.hasOwn', () => {
    withoutHasOwn(() => {
      expect(() => registerMatomo(fakeMeasurer().measurer)()).not.toThrow()
    })
  })

  it('returns a function that stops it, sending or dropping what waits', () => {
    const { measurer, emit } = fakeMeasurer()
    const stop = register(measurer)
    emit(readTime(10))
    matomoReady()
    stop()
    expect(pushed).toEqual([['trackEvent', 'Reading', 'read 10s', 'An article']])

    // Stopped, it neither receives reports nor listens to the page.
    emit(readTime(30))
    setVisibility('hidden')
    pagehide()
    ended()
    expect(pushed).toHaveLength(1)
  })

  it('warns once when it is stopped with reports that Matomo never took', () => {
    const { measurer, emit } = fakeMeasurer()
    const stop = register(measurer)
    emit(readTime(10))
    stop()
    expect(warn).toHaveBeenCalledTimes(1)
    pagehide()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('keeps each registration to itself', () => {
    matomoReady()
    const first = fakeMeasurer()
    const second = fakeMeasurer()
    register(first.measurer)
    register(second.measurer)
    first.emit(readTime(10))
    expect(pushed).toHaveLength(1)
  })
})
