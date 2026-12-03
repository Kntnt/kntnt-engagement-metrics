import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import type { Config, Measurer, Metrics } from '@kntnt/engagement-metrics'
import { registerOverlay } from './overlay.js'

// The overlay renders in a closed shadow root, which the page cannot reach.
// The tests capture the root as attachShadow() returns it. jsdom has no
// layout, so an element counts as visible here when neither it nor an
// ancestor is hidden; the built file is tested in Playwright.

const tag = 'kntnt-engagement-metrics-overlay'

let attachShadow: ReturnType<typeof spyOn>
let destroy: (() => void) | undefined

/** The overlay's shadow root, as the latest attachShadow() returned it. */
const shadow = (): ShadowRoot => attachShadow.mock.results.at(-1)?.value

/** Whether a node in the overlay is shown, as far as jsdom can tell. */
const shown = (node: Element) =>
  node.localName !== 'style' &&
  !node.closest('[hidden]') &&
  !document.querySelector<HTMLElement>(tag)?.hidden

/** The labels of the buttons that are shown. */
const buttons = () =>
  [...shadow().querySelectorAll('button')].filter(shown).map((button) => button.textContent)

/** Clicks the shown button with this label. */
const press = (label: string) =>
  [...shadow().querySelectorAll('button')]
    .find((button) => shown(button) && button.textContent === label)
    ?.click()

/** The rows of the result card that are shown, as [label, value]. */
const result = () =>
  [...shadow().querySelectorAll('dt')]
    .filter(shown)
    .map((term) => [term.textContent, term.nextElementSibling?.textContent])

/** Settings as a measurer reports them in inspect(). */
const config: Config = {
  root: null,
  text: 'p, li',
  exclude: '.ad',
  readingSpeed: 900,
  readingZone: 0.5,
  scrollSpeed: 50,
  scrollAverage: 200,
  scrollRelease: 500,
  coverageInterval: 3000,
  reportingThreshold: 10,
  readingTimeMilestones: [10, 30],
  readingRatioMilestones: [50],
  scrollDepthMilestones: [25, 100],
  observe: false,
}

/** A measurer whose metrics the test sets. Check mode reads only these and the settings. */
function fakeMeasurer() {
  const state = { metrics: { readingTime: 0, readingRatio: 0, scrollDepth: 0 } as Metrics }
  const measurer = {
    getMetrics: () => state.metrics,
    inspect: () => ({ metrics: state.metrics, config }),
  } as unknown as Measurer
  return { measurer, state }
}

/** Gives the page a clipboard, or takes it away with `undefined`. */
const clipboard = (value: Partial<Clipboard> | undefined) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value })

/** Lets pending promises, such as a copy to the clipboard, settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  attachShadow = spyOn(Element.prototype, 'attachShadow')
})

afterEach(() => {
  destroy?.()
  destroy = undefined
  attachShadow.mockRestore()
  delete (navigator as { clipboard?: Clipboard }).clipboard
  document.body.textContent = ''
  document.title = ''
})

describe('check mode', () => {
  it('shows only a start button, in a closed shadow root', () => {
    const { measurer } = fakeMeasurer()
    destroy = registerOverlay(measurer, { mode: 'check' }).destroy
    const host = document.querySelector<HTMLElement>(tag)
    expect(host).not.toBeNull()
    expect(host?.shadowRoot).toBeNull()
    expect(buttons()).toEqual(['Start'])
    const text = [...shadow().querySelectorAll('*')]
      .filter((node) => shown(node) && node.children.length === 0)
      .map((node) => node.textContent?.trim())
      .filter(Boolean)
    expect(text).toEqual(['Start'])
  })

  it('shows the time passed and the metrics added between start and stop', () => {
    const { measurer, state } = fakeMeasurer()
    const now = spyOn(performance, 'now')
    destroy = registerOverlay(measurer, { mode: 'check' }).destroy

    state.metrics = { readingTime: 12.4, readingRatio: 0.1, scrollDepth: 0.25 }
    now.mockReturnValue(10_000)
    press('Start')
    expect(buttons()).toEqual(['Stop'])
    expect(result()).toEqual([])

    state.metrics = { readingTime: 96.6, readingRatio: 0.55, scrollDepth: 0.875 }
    now.mockReturnValue(135_300)
    press('Stop')
    now.mockRestore()
    expect(result()).toEqual([
      ['Time passed', '125 s'],
      ['Reading time', '84 s'],
      ['Reading ratio', '45 %'],
      ['Scroll depth', '63 %'],
    ])
  })

  it('copies the result as JSON, with the URL, the title and the settings', async () => {
    const { measurer, state } = fakeMeasurer()
    const copied: string[] = []
    clipboard({ writeText: async (text: string) => void copied.push(text) })
    const now = spyOn(performance, 'now')
    document.title = 'A long read'
    destroy = registerOverlay(measurer, { mode: 'check' }).destroy

    state.metrics = { readingTime: 3, readingRatio: 0.125, scrollDepth: 0.5 }
    now.mockReturnValue(2_000)
    press('Start')
    state.metrics = { readingTime: 63.5, readingRatio: 0.625, scrollDepth: 1 }
    now.mockReturnValue(92_500)
    press('Stop')
    now.mockRestore()
    expect(buttons()).toEqual(['Copy JSON', 'Start'])

    press('Copy JSON')
    await settled()
    expect(copied).toHaveLength(1)
    expect(JSON.parse(copied[0] ?? '')).toEqual({
      url: 'https://localhost/',
      title: 'A long read',
      elapsed: 90.5,
      added: { readingTime: 60.5, readingRatio: 0.5, scrollDepth: 0.5 },
      config,
    })
    expect(buttons()).toEqual(['Copied', 'Start'])
  })

  // The clipboard API exists only on secure pages, and a phone reading a
  // development server over the local network is not one.
  for (const [name, value] of [
    ['no clipboard', undefined],
    ['a refused copy', { writeText: () => Promise.reject(new Error('Not allowed')) }],
  ] as const) {
    it(`with ${name}, shows the JSON selected, to copy by hand`, async () => {
      const { measurer, state } = fakeMeasurer()
      clipboard(value)
      destroy = registerOverlay(measurer, { mode: 'check' }).destroy
      press('Start')
      state.metrics = { readingTime: 20, readingRatio: 0.25, scrollDepth: 0.5 }
      press('Stop')
      expect(shadow().querySelector('textarea')?.hidden).toBe(true)

      press('Copy JSON')
      await settled()
      const field = shadow().querySelector('textarea')
      expect(field && shown(field)).toBe(true)
      expect(field?.readOnly).toBe(true)
      expect(JSON.parse(field?.value ?? '')).toMatchObject({
        added: { readingTime: 20, readingRatio: 0.25, scrollDepth: 0.5 },
        config,
      })
      expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, field?.value.length])
    })
  }
})

describe('options', () => {
  it('an unknown mode warns once and gets the default, inspect mode', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'chek' as 'check' }).destroy
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"chek"')
    expect(buttons()).not.toContain('Start')
    warn.mockRestore()
  })
})

describe('rendering', () => {
  it('styles only its own shadow root, with a <style> where stylesheets cannot be adopted', () => {
    const before = document.head.cloneNode(true)
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
    expect('adoptedStyleSheets' in shadow()).toBe(false)
    expect(shadow().querySelectorAll('style')).toHaveLength(1)
    expect(shadow().querySelector('style')?.textContent).toContain(':host')
    expect(document.head.isEqualNode(before)).toBe(true)
    expect(document.querySelectorAll('style')).toHaveLength(0)
  })
})

describe('the hotkey', () => {
  /** Presses `code` with Ctrl+Shift, or with the modifiers given; returns whether it was cancelled. */
  const key = (code: string, modifiers = { ctrlKey: true, shiftKey: true }) => {
    const init = { code, bubbles: true, cancelable: true, ...modifiers }
    const event = new window.KeyboardEvent('keydown', init)
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  }
  const host = () => document.querySelector<HTMLElement>(tag)

  it('Ctrl+Shift+D hides and shows the overlay, and a running check goes on', () => {
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
    press('Start')
    expect(key('KeyD', { ctrlKey: true, shiftKey: false })).toBe(false)
    expect(key('KeyD', { ctrlKey: false, shiftKey: true })).toBe(false)
    expect(host()?.hidden).toBe(false)

    expect(key('KeyD')).toBe(true)
    expect(host()?.hidden).toBe(true)
    expect(key('KeyD')).toBe(true)
    expect(host()?.hidden).toBe(false)
    expect(buttons()).toEqual(['Stop'])
  })

  it('is the key given in the options', () => {
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check', hotkey: 'KeyK' }).destroy
    expect(key('KeyD')).toBe(false)
    expect(host()?.hidden).toBe(false)
    expect(key('KeyK')).toBe(true)
    expect(host()?.hidden).toBe(true)
  })

  it('stops working when the overlay is destroyed', () => {
    registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy()
    expect(host()).toBeNull()
    expect(key('KeyD')).toBe(false)
  })
})
