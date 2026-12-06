import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { version } from '../package.json'
import { boot } from './boot.js'
import type { Config, Measurer } from './types.js'

// The script-tag file runs boot(document.currentScript). jsdom has no layout,
// so these tests cover only the wiring; the built file is tested in
// Playwright (docs/testing-strategy.md).

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

// jsdom has no IntersectionObserver either, which start() sets up to notice
// text that comes into sight sideways (ADR-0016). Install one here rather
// than rely on another test file having left its own behind: the order in
// which files run differs between macOS and CI's Linux.
class FakeIntersectionObserver {
  observe() {}
  disconnect() {}
}

const brand = Symbol.for('kntnt-engagement-metrics')

interface Namespace {
  readonly version: string
  readonly createMeasurer: (config?: Partial<Config>) => Measurer
  readonly measurer: Measurer
  readonly [brand]: true
}

/** The page's KntntEngagementMetrics, whatever it holds. */
const namespace = () =>
  (window as unknown as { KntntEngagementMetrics?: Namespace }).KntntEngagementMetrics

/** A script tag with these attributes, as document.currentScript gives it. */
const script = (attributes: Record<string, string> = {}) => {
  const tag = document.createElement('script')
  for (const [name, value] of Object.entries(attributes)) tag.setAttribute(name, value)
  return tag
}

let warn: ReturnType<typeof spyOn>

beforeEach(() => {
  Object.assign(globalThis, {
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
  })
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  document.body.innerHTML = '<article><h1>Title</h1><p>Some text.</p></article>'
})

afterEach(() => {
  const found = namespace()
  if (found?.[brand]) found.measurer.stop()
  delete (window as unknown as { KntntEngagementMetrics?: Namespace }).KntntEngagementMetrics
  warn.mockRestore()
  document.body.textContent = ''
})

describe('boot', () => {
  it('creates a measurer from its script tag, starts it and sets up the branded namespace', () => {
    boot(script({ 'data-reading-speed': '900', 'data-scroll-depth-milestones': '50 10' }))
    const found = namespace()
    expect(found?.[brand]).toBe(true)
    expect(found?.version).toBe(version)
    expect(found?.measurer.isRunning).toBe(true)
    expect(found?.measurer.inspect().config).toMatchObject({
      readingSpeed: 900,
      scrollDepthMilestones: [10, 50],
    })
    expect(found?.createMeasurer({ readingSpeed: 700 }).inspect().config.readingSpeed).toBe(700)
    expect(warn).not.toHaveBeenCalled()
  })

  it('refuses a second copy, with one warning', () => {
    boot(script())
    const first = namespace()
    const listeners = spyOn(window, 'addEventListener')
    boot(script({ 'data-reading-speed': '900' }))
    expect(namespace()).toBe(first)
    expect(first?.measurer.inspect().config.readingSpeed).toBe(1100)
    // The second copy neither starts a measurer nor waits to start one.
    expect(listeners).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    listeners.mockRestore()
  })

  it('is not stopped by an element with id="KntntEngagementMetrics"', () => {
    document.body.insertAdjacentHTML('afterbegin', '<div id="KntntEngagementMetrics"></div>')
    // The browser exposes the element under the namespace's name.
    expect(namespace()).toBe(document.getElementById('KntntEngagementMetrics') as never)
    boot(script())
    expect(namespace()?.[brand]).toBe(true)
    expect(namespace()?.measurer.isRunning).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('with data-start="manual" creates the measurer without starting it', () => {
    boot(script({ 'data-start': 'manual' }))
    const measurer = namespace()?.measurer
    expect(measurer?.isRunning).toBe(false)
    document.dispatchEvent(new Event('DOMContentLoaded'))
    expect(measurer?.isRunning).toBe(false)
    measurer?.start()
    expect(measurer?.isRunning).toBe(true)
  })

  it('starts once the document has been parsed', () => {
    // A script tag in the head without defer runs while the page is parsed.
    let readyState: DocumentReadyState = 'loading'
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState })
    boot(script())
    expect(namespace()?.measurer.isRunning).toBe(false)
    readyState = 'interactive'
    document.dispatchEvent(new Event('DOMContentLoaded'))
    expect(namespace()?.measurer.isRunning).toBe(true)
    delete (document as { readyState?: unknown }).readyState
  })

  it('does not start once the document has been parsed if stop() came first', () => {
    let readyState: DocumentReadyState = 'loading'
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState })
    try {
      boot(script())
      // The site's own script, run before the page is parsed, decides not
      // to measure, for example because the visitor has declined.
      const measurer = namespace()?.measurer
      measurer?.stop()
      readyState = 'interactive'
      document.dispatchEvent(new Event('DOMContentLoaded'))
      expect(measurer?.isRunning).toBe(false)
      // The site can still start it later.
      measurer?.start()
      expect(measurer?.isRunning).toBe(true)
    } finally {
      delete (document as { readyState?: unknown }).readyState
    }
  })
})

describe('boot in an older browser (ADR-0005)', () => {
  it('does nothing, silently, without ResizeObserver', () => {
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
    const listeners = spyOn(document, 'addEventListener')
    expect(() => boot(script())).not.toThrow()
    expect(namespace()).toBeUndefined()
    expect(listeners).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    listeners.mockRestore()
  })

  it('does nothing, silently, without Intl.Segmenter', () => {
    const segmenter = Intl.Segmenter
    delete (Intl as { Segmenter?: unknown }).Segmenter
    try {
      expect(() => boot(script())).not.toThrow()
      expect(namespace()).toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      Object.assign(Intl, { Segmenter: segmenter })
    }
  })

  it('does nothing, silently, without Element.checkVisibility', () => {
    // Safari before 17.4 has the two above, but not this.
    const prototype = window.Element.prototype as { checkVisibility?: unknown }
    const checkVisibility = prototype.checkVisibility
    delete prototype.checkVisibility
    try {
      expect(() => boot(script())).not.toThrow()
      expect(namespace()).toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      prototype.checkVisibility = checkVisibility
    }
  })
})
