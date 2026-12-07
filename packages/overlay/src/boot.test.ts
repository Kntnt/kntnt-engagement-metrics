import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Measurer, Metrics } from '@kntnt/engagement-metrics'
import { boot } from './boot.js'

// The overlay's script-tag file runs boot(document.currentScript). jsdom has
// no layout, so these tests cover only the wiring; the built file is tested
// in Playwright.

const brand = Symbol.for('kntnt-engagement-metrics')
const guard = Symbol.for('kntnt-engagement-metrics-overlay')
const tag = 'kntnt-engagement-metrics-overlay'

type Page = Record<string | symbol, unknown>

let attachShadow: ReturnType<typeof spyOn>
let warn: ReturnType<typeof spyOn>
let teardowns: (() => void)[] = []

/** A script tag with these attributes, as document.currentScript gives it. */
const script = (attributes: Record<string, string> = {}) => {
  const tag = document.createElement('script')
  for (const [name, value] of Object.entries(attributes)) tag.setAttribute(name, value)
  return tag
}

/** Runs the script-tag file's code for `tag`, and undoes it after the test. */
const run = (tag: HTMLScriptElement) => teardowns.push(boot(tag))

/** The measurer the core's script-tag file would have put in its namespace. */
const measurer = {
  getMetrics: (): Metrics => ({ readingTime: 0, readingRatio: 0, scrollDepth: 0 }),
  inspect: () => ({ config: {} }),
} as unknown as Measurer

/** Sets up the core's branded namespace, as its script-tag file does. */
const loadCore = () =>
  Object.assign(window, { KntntEngagementMetrics: { measurer, [brand]: true } })

/** The overlays on the page. */
const hosts = () => document.querySelectorAll<HTMLElement>(tag)

/** The labels of the buttons shown in the latest overlay. */
const buttons = () => {
  const root: ShadowRoot | undefined = attachShadow.mock.results.at(-1)?.value
  return [...(root?.querySelectorAll('button') ?? [])]
    .filter((button) => !button.closest('[hidden]'))
    .map((button) => button.textContent)
}

/** Presses Ctrl+Shift+`code`. */
const key = (code: string) =>
  document.body.dispatchEvent(
    new window.KeyboardEvent('keydown', { code, ctrlKey: true, shiftKey: true, bubbles: true }),
  )

beforeEach(() => {
  attachShadow = spyOn(Element.prototype, 'attachShadow')
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  for (const teardown of teardowns) teardown()
  teardowns = []
  attachShadow.mockRestore()
  warn.mockRestore()
  delete (window as unknown as Page).KntntEngagementMetrics
  delete (window as unknown as Page)[guard]
  delete (document as unknown as Page).readyState
  document.body.textContent = ''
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

describe('boot', () => {
  it("shows the core's measurer in the mode and with the hotkey of its script tag", () => {
    loadCore()
    run(script({ 'data-mode': 'check', 'data-hotkey': 'KeyK' }))
    expect(hosts()).toHaveLength(1)
    expect(buttons()).toEqual(['Start'])
    key('KeyK')
    expect(hosts()[0]?.hidden).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  /** Pretends the document is in this ready state. */
  const readyState = (state: DocumentReadyState) =>
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => state })

  // A tag in the head runs while the document loads, and a deferred tag
  // runs after it has been parsed, but both before DOMContentLoaded, so
  // the core's tag may come after either.
  for (const state of ['loading', 'interactive'] as const) {
    it(`run while the document is ${state}, waits for DOMContentLoaded and the core`, () => {
      readyState(state)
      run(script({ 'data-mode': 'check' }))
      expect(hosts()).toHaveLength(0)
      loadCore()
      document.dispatchEvent(new window.Event('DOMContentLoaded'))
      expect(hosts()).toHaveLength(1)
      expect(buttons()).toEqual(['Start'])
      // The load event that follows adds nothing.
      window.dispatchEvent(new window.Event('load'))
      expect(hosts()).toHaveLength(1)
      expect(warn).not.toHaveBeenCalled()
    })
  }

  // An async tag may run after DOMContentLoaded, when only load is left.
  it('run after DOMContentLoaded, shows the overlay at load', () => {
    readyState('interactive')
    loadCore()
    run(script({ 'data-mode': 'check' }))
    expect(hosts()).toHaveLength(0)
    window.dispatchEvent(new window.Event('load'))
    expect(hosts()).toHaveLength(1)
  })

  it('without the core, warns once and shows nothing', () => {
    run(script({ 'data-mode': 'check' }))
    expect(hosts()).toHaveLength(0)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('is not fooled by an element with id="KntntEngagementMetrics"', () => {
    document.body.insertAdjacentHTML('afterbegin', '<div id="KntntEngagementMetrics"></div>')
    expect((window as unknown as Page).KntntEngagementMetrics).toBeDefined()
    run(script({ 'data-mode': 'check' }))
    expect(hosts()).toHaveLength(0)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('boots from its tag, raising nothing, without Object.hasOwn', () => {
    // The core's script-tag file sets up no namespace in such a browser.
    withoutHasOwn(() => {
      expect(() => run(script({ 'data-mode': 'check' }))).not.toThrow()
    })
  })

  it('takes its hotkey from its own tag, not from Object.prototype', () => {
    // For a name the tag does not have, the dataset gives the property of
    // its prototype chain, which ends in Object.prototype. The mode is read
    // in the same way, and Playwright tests it with the core's measurer.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.hotkey = 'KeyX'
    try {
      loadCore()
      run(script({ 'data-mode': 'check' }))
      key('KeyD')
    } finally {
      delete prototype.hotkey
    }
    expect(hosts()[0]?.hidden).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('refuses a second copy, with one warning', () => {
    loadCore()
    run(script({ 'data-mode': 'check' }))
    run(script({ 'data-mode': 'check' }))
    expect(hosts()).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
