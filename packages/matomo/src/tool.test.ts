import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Command } from './send.js'
import { findMatomo } from './tool.js'

// Matomo as a page can have it (docs/testing-strategy.md, *Add-ons, tool*;
// ADR-0011). The stubs reproduce only what the add-on depends on.

type Page = Record<string, unknown>

const event: Command = ['trackEvent', 'Reading', 'read 10s', 'An article']

let warn: ReturnType<typeof spyOn>
/** Calls to Matomo's methods that create a tracker or touch consent. */
let forbidden: string[]

/**
 * Matomo's global after matomo.js has run (or is still loading, with
 * `initialized: false`), with `trackers` async trackers.
 */
const matomo = ({ initialized = true, trackers = 1 } = {}) => {
  const record = (name: string) => () => {
    forbidden.push(name)
  }
  return {
    initialized,
    getAsyncTrackers: () => Array.from({ length: trackers }, () => ({})),
    getAsyncTracker: record('getAsyncTracker'),
    getTracker: record('getTracker'),
    addTracker: record('addTracker'),
    setConsentGiven: record('setConsentGiven'),
  }
}

/** Matomo's `_paq` once loaded: an object whose push() runs the command. */
const proxy = () => {
  const pushed: unknown[] = []
  return { pushed, paq: { push: (...commands: unknown[]) => pushed.push(...commands) } }
}

beforeEach(() => {
  forbidden = []
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
  delete (window as unknown as Page)._paq
  delete (window as unknown as Page).Matomo
  document.body.textContent = ''
})

describe('ready', () => {
  it('is false when Matomo is absent', () => {
    expect(findMatomo().ready()).toBe(false)
  })

  it("is false with only the snippet's _paq array, before matomo.js has loaded", () => {
    Object.assign(window, { _paq: [['trackPageView']] })
    expect(findMatomo().ready()).toBe(false)
  })

  it('is false while Matomo has not finished initialising', () => {
    Object.assign(window, { _paq: [], Matomo: matomo({ initialized: false }) })
    expect(findMatomo().ready()).toBe(false)
  })

  it('is false while no async tracker exists, as under Tag Manager before its tracker', () => {
    Object.assign(window, { _paq: proxy().paq, Matomo: matomo({ trackers: 0 }) })
    expect(findMatomo().ready()).toBe(false)
  })

  it('is true once Matomo is initialised and has an async tracker', () => {
    Object.assign(window, { _paq: proxy().paq, Matomo: matomo() })
    expect(findMatomo().ready()).toBe(true)
  })

  it('follows Matomo as it loads, without being found again', () => {
    const found = findMatomo()
    expect(found.ready()).toBe(false)
    Object.assign(window, { _paq: proxy().paq, Matomo: matomo() })
    expect(found.ready()).toBe(true)
  })

  it('is false, and does not throw, when Matomo throws', () => {
    Object.assign(window, {
      Matomo: {
        initialized: true,
        getAsyncTrackers: () => {
          throw new Error('broken')
        },
      },
    })
    expect(findMatomo().ready()).toBe(false)
  })

  it('is false when an element with id="Matomo" stands in for Matomo', () => {
    const element = document.createElement('div')
    element.id = 'Matomo'
    document.body.append(element)
    expect(findMatomo().ready()).toBe(false)
  })

  it('never creates a tracker or touches consent', () => {
    Object.assign(window, { _paq: proxy().paq, Matomo: matomo() })
    const found = findMatomo()
    found.ready()
    found.push(event)
    expect(forbidden).toEqual([])
  })
})

describe('push', () => {
  it('pushes the command to _paq as it is', () => {
    const { pushed, paq } = proxy()
    Object.assign(window, { _paq: paq, Matomo: matomo() })
    findMatomo().push(event)
    expect(pushed).toEqual([event])
  })

  it('catches a throwing tracker and warns once, however often it throws', () => {
    Object.assign(window, {
      _paq: {
        push: () => {
          throw new Error('tracker failed')
        },
      },
      Matomo: matomo(),
    })
    const found = findMatomo()
    expect(() => {
      found.push(event)
      found.push(event)
    }).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect((warn.mock.calls[0]?.[1] as Error | undefined)?.message).toBe('tracker failed')
  })

  it('catches a tracker that throws something that cannot be turned into a string', () => {
    for (const thrown of [Symbol('broken'), Object.create(null)]) {
      warn.mockClear()
      Object.assign(window, {
        _paq: {
          push: () => {
            throw thrown
          },
        },
        Matomo: matomo(),
      })
      expect(() => findMatomo().push(event)).not.toThrow()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]).toContain(thrown)
    }
  })

  it('warns, and does not throw, when Matomo is ready but _paq is missing', () => {
    Object.assign(window, { Matomo: matomo() })
    expect(() => findMatomo().push(event)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
