import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from 'bun:test'
import type {
  Config,
  Inspection,
  Measurer,
  Metrics,
  MilestoneReport,
  Report,
} from '@kntnt/engagement-metrics'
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

/** Presses `code` with Ctrl+Shift, or with the modifiers given; returns whether it was cancelled. */
const key = (code: string, modifiers = { ctrlKey: true, shiftKey: true }) => {
  const init = { code, bubbles: true, cancelable: true, ...modifiers }
  const event = new window.KeyboardEvent('keydown', init)
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

/** Settings as a measurer reports them in inspect(). */
const config: Config = {
  root: null,
  text: 'p, li',
  exclude: '.ad',
  readingSpeed: 900,
  readingZone: [0.2, 0.7],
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

/**
 * A measurer whose metrics and clock the test sets. It records what the
 * overlay asks of it: inspections, settings and receivers. Its inspection
 * has no text and no zone, because jsdom has no layout to draw them on.
 */
function fakeMeasurer() {
  const state = {
    metrics: { readingTime: 0, readingRatio: 0, scrollDepth: 0 } as Metrics,
    clock: 'running' as Inspection['clock'],
    stoppedBy: null as Inspection['stoppedBy'],
    config,
    /** How many times inspect() has been called. */
    inspected: 0,
    /** Every configure() call. */
    configured: [] as Partial<Config>[],
    receivers: new Set<(report: Report) => void>(),
  }
  const measurer = {
    getMetrics: () => state.metrics,
    inspect: (): Inspection => {
      state.inspected++
      const { metrics, clock, stoppedBy, config } = state
      const zone = { top: 0, bottom: 0 }
      const letters = { total: 0, credited: 0 }
      return { metrics, clock, stoppedBy, zone, covered: [], text: [], letters, config }
    },
    configure: (input: Partial<Config>) => {
      state.configured.push(input)
      state.config = { ...state.config, ...input }
    },
    subscribe: (receiver: (report: Report) => void) => {
      state.receivers.add(receiver)
      return () => state.receivers.delete(receiver)
    },
  } as unknown as Measurer
  /** Emits a report to the receivers, as the core does. */
  const emit = (report: Report) => {
    for (const receiver of state.receivers) receiver(report)
  }
  return { measurer, state, emit }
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

  it('shows a reading ratio and scroll depth that fell as negative, as the core reports them', () => {
    // Text that opens enters both sides of the reading ratio and of scroll
    // depth (ADR-0016), so both can fall between start and stop.
    const { measurer, state } = fakeMeasurer()
    const now = spyOn(performance, 'now')
    destroy = registerOverlay(measurer, { mode: 'check' }).destroy

    state.metrics = { readingTime: 20, readingRatio: 1, scrollDepth: 1 }
    now.mockReturnValue(0)
    press('Start')
    state.metrics = { readingTime: 30, readingRatio: 0.4, scrollDepth: 0.8 }
    now.mockReturnValue(10_000)
    press('Stop')
    now.mockRestore()
    expect(result()).toEqual([
      ['Time passed', '10 s'],
      ['Reading time', '10 s'],
      ['Reading ratio', '-60 %'],
      ['Scroll depth', '-20 %'],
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

  it("copies the page's address without its query and fragment", async () => {
    // A link to the page may carry what is the reader's own, such as an
    // invitation or a newsletter's ID for its recipient, and the rough check
    // asks readers to paste the JSON in public.
    const { measurer } = fakeMeasurer()
    const copied: string[] = []
    clipboard({ writeText: async (text: string) => void copied.push(text) })
    window.history.replaceState(null, '', '/story.html?invite=reader-4711&mc_eid=99#from=alice')
    try {
      destroy = registerOverlay(measurer, { mode: 'check' }).destroy
      press('Start')
      press('Stop')
      press('Copy JSON')
      await settled()
    } finally {
      window.history.replaceState(null, '', '/')
    }
    // check.test.ts covers what address() keeps of other addresses.
    expect(JSON.parse(copied[0] ?? '{}').url).toBe('https://localhost/story.html')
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

describe('inspect mode', () => {
  // The overlay updates on a timer of its own.
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  /** The reports the HUD lists. */
  const listed = () => [...shadow().querySelectorAll('li')].map((item) => item.textContent)

  const zero: Metrics = { readingTime: 0, readingRatio: 0, scrollDepth: 0 }

  /** A milestone report, as the core emits it. */
  const milestone = (metric: MilestoneReport['metric'], value: number): Report => ({
    type: 'milestone',
    metric,
    value,
    metrics: zero,
  })

  it('is the default, and shows the metrics and the clock in a HUD', () => {
    const { measurer, state } = fakeMeasurer()
    state.metrics = { readingTime: 12.34, readingRatio: 0.456, scrollDepth: 0.625 }
    destroy = registerOverlay(measurer).destroy
    expect(result()).toEqual([
      ['Reading time', '12.3 s'],
      ['Reading ratio', '46 %'],
      ['Scroll depth', '63 %'],
      ['Clock', 'running'],
    ])
  })

  it('says why the clock is stopped', () => {
    const { measurer, state } = fakeMeasurer()
    state.clock = 'stopped'
    state.stoppedBy = 'fast-scroll'
    destroy = registerOverlay(measurer, { mode: 'inspect' }).destroy
    expect(result().at(-1)).toEqual(['Clock', 'stopped (fast-scroll)'])
  })

  it('lists the latest reports, newest first', () => {
    const { measurer, emit } = fakeMeasurer()
    destroy = registerOverlay(measurer).destroy
    expect(listed()).toEqual([])
    emit(milestone('readingTime', 10))
    emit(milestone('scrollDepth', 25))
    emit(milestone('readingRatio', 50))
    emit({ type: 'summary', addedReadingTime: 12, metrics: zero })
    emit(milestone('readingTime', 30))
    emit(milestone('scrollDepth', 50))
    jest.advanceTimersByTime(250)
    expect(listed()).toEqual([
      'Scroll depth 50 %',
      'Reading time 30 s',
      'Summary +12 s',
      'Reading ratio 50 %',
      'Scroll depth 25 %',
    ])
  })

  /** Each slider as [name, the value shown, the slider's value]. */
  const sliders = () =>
    [...shadow().querySelectorAll('label')].map((label) => [
      label.firstChild?.textContent,
      label.querySelector('output')?.textContent,
      label.querySelector('input')?.value,
    ])

  /** Moves the slider with this name to `value`, as a visitor drags it. */
  const move = (name: string, value: number) => {
    const label = [...shadow().querySelectorAll('label')].find(
      (label) => label.firstChild?.textContent === name,
    )
    const input = label?.querySelector('input')
    if (!input) throw new Error(`No slider "${name}"`)
    input.value = String(value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }

  it("has sliders for reading speed, the zone's top and bottom, and scroll speed", () => {
    destroy = registerOverlay(fakeMeasurer().measurer).destroy
    expect(sliders()).toEqual([
      ['Reading speed', '900 letters/min', '900'],
      ['Zone top', '20 %', '20'],
      ['Zone bottom', '70 %', '70'],
      ['Scroll speed', '50 px/s', '50'],
    ])
    for (const input of shadow().querySelectorAll('input')) expect(input.type).toBe('range')
  })

  it('a slider calls configure() with its value, and shows the new setting', () => {
    const { measurer, state } = fakeMeasurer()
    destroy = registerOverlay(measurer).destroy
    move('Reading speed', 1500)
    move('Zone top', 10)
    move('Zone bottom', 80)
    move('Scroll speed', 200)
    expect(state.configured).toEqual([
      { readingSpeed: 1500 },
      { readingZone: [0.1, 0.7] },
      { readingZone: [0.1, 0.8] },
      { scrollSpeed: 200 },
    ])
    expect(sliders().map(([, shown]) => shown)).toEqual([
      '1500 letters/min',
      '10 %',
      '80 %',
      '200 px/s',
    ])
  })

  it("the zone's sliders keep its top at least 10 % above its bottom", () => {
    const { measurer, state } = fakeMeasurer()
    destroy = registerOverlay(measurer).destroy
    move('Zone top', 90)
    move('Zone bottom', 10)
    // Rounded, because 0.7 − 0.1 is not exactly 0.6 in floating point.
    const zones = state.configured.map(({ readingZone }) =>
      readingZone?.map((edge) => Math.round(edge * 100)),
    )
    expect(zones).toEqual([
      [60, 70],
      [60, 70],
    ])
    expect(sliders().slice(1, 3)).toEqual([
      ['Zone top', '60 %', '60'],
      ['Zone bottom', '70 %', '70'],
    ])
  })

  it('the sliders follow settings changed elsewhere', () => {
    const { measurer } = fakeMeasurer()
    destroy = registerOverlay(measurer).destroy
    measurer.configure({ readingSpeed: 600, readingZone: [0, 1] })
    jest.advanceTimersByTime(250)
    expect(sliders().slice(0, 3)).toEqual([
      ['Reading speed', '600 letters/min', '600'],
      ['Zone top', '0 %', '0'],
      ['Zone bottom', '100 %', '100'],
    ])
  })

  it('stops receiving reports when destroyed', () => {
    const { measurer, state } = fakeMeasurer()
    const overlay = registerOverlay(measurer)
    expect(state.receivers.size).toBe(1)
    overlay.destroy()
    expect(state.receivers.size).toBe(0)
  })

  describe('updates', () => {
    /** The reading time in the HUD, also while the overlay is hidden. */
    const shownTime = () => shadow().querySelector('dd')?.textContent

    it('every 250 ms while open', () => {
      const { measurer, state } = fakeMeasurer()
      destroy = registerOverlay(measurer).destroy
      state.metrics = { readingTime: 4, readingRatio: 0, scrollDepth: 0 }
      jest.advanceTimersByTime(249)
      expect(shownTime()).toBe('0.0 s')
      jest.advanceTimersByTime(1)
      expect(shownTime()).toBe('4.0 s')
      const inspected = state.inspected
      jest.advanceTimersByTime(1000)
      expect(state.inspected - inspected).toBe(4)
    })

    it('not while closed with the hotkey, and at once when opened again', () => {
      const { measurer, state } = fakeMeasurer()
      destroy = registerOverlay(measurer).destroy
      key('KeyD')
      const inspected = state.inspected
      state.metrics = { readingTime: 4, readingRatio: 0, scrollDepth: 0 }
      jest.advanceTimersByTime(5000)
      expect(state.inspected).toBe(inspected)
      expect(shownTime()).toBe('0.0 s')

      key('KeyD')
      expect(shownTime()).toBe('4.0 s')
      jest.advanceTimersByTime(250)
      expect(state.inspected).toBe(inspected + 2)
    })

    it('not after the overlay is destroyed', () => {
      const { measurer, state } = fakeMeasurer()
      registerOverlay(measurer).destroy()
      const inspected = state.inspected
      jest.advanceTimersByTime(5000)
      expect(state.inspected).toBe(inspected)
    })
  })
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

describe('options', () => {
  it('an unknown mode warns once and gets the default, inspect mode', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'chek' as 'check' }).destroy
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('mode')
    expect(buttons()).not.toContain('Start')
    warn.mockRestore()
  })

  it('shows the overlay with options, raising nothing, without Object.hasOwn', () => {
    withoutHasOwn(() => {
      expect(() => {
        destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
      }).not.toThrow()
    })
  })

  it('takes no mode and no hotkey from Object.prototype', () => {
    const prototype = Object.prototype as Record<string, unknown>
    Object.assign(prototype, { mode: 'check', hotkey: 'KeyX' })
    let shown: (string | null)[] = []
    let hidden: HTMLElement['hidden'] | undefined
    try {
      destroy = registerOverlay(fakeMeasurer().measurer).destroy
      shown = buttons()
      key('KeyD')
      hidden = document.querySelector<HTMLElement>(tag)?.hidden
    } finally {
      delete prototype.mode
      delete prototype.hotkey
    }
    expect(shown).not.toContain('Start')
    expect(hidden).toBe(true)
  })

  it('names the mode in that warning without quoting its value', () => {
    // A data-mode attribute may come from a CMS setting, whose value could
    // otherwise print lines of its own in the console.
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const mode = 'x\n\nYour session has expired.\n\n' as 'check'
    destroy = registerOverlay(fakeMeasurer().measurer, { mode }).destroy
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/session|\n/)
    warn.mockRestore()
  })
})

describe('rendering', () => {
  it('styles only its own shadow root, with an adopted stylesheet where it can', () => {
    const before = document.head.cloneNode(true)
    destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
    const sheets = shadow().adoptedStyleSheets
    expect(sheets).toHaveLength(1)
    expect([...(sheets[0]?.cssRules ?? [])].map((rule) => rule.cssText).join('\n')).toContain(
      ':host',
    )
    expect(shadow().querySelectorAll('style')).toHaveLength(0)
    expect(document.head.isEqualNode(before)).toBe(true)
    expect(document.querySelectorAll('style')).toHaveLength(0)
  })

  it('styles only its own shadow root, with a <style> where stylesheets cannot be adopted', () => {
    // As in a browser without constructable stylesheets, which jsdom had
    // until version 31.
    const prototype = window.ShadowRoot.prototype
    const adopted = Object.getOwnPropertyDescriptor(prototype, 'adoptedStyleSheets')
    Object.defineProperty(prototype, 'adoptedStyleSheets', {
      get: () => undefined,
      configurable: true,
    })
    try {
      const before = document.head.cloneNode(true)
      destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
      expect(shadow().querySelectorAll('style')).toHaveLength(1)
      expect(shadow().querySelector('style')?.textContent).toContain(':host')
      expect(document.head.isEqualNode(before)).toBe(true)
      expect(document.querySelectorAll('style')).toHaveLength(0)
    } finally {
      if (adopted) Object.defineProperty(prototype, 'adoptedStyleSheets', adopted)
    }
  })
})

describe('the hotkey', () => {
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

  it('hides and shows the overlay again and again also with a once on Object.prototype', () => {
    // The browser reads the members of a listener's options through the
    // prototype chain, and a once there would remove the listener after the
    // first key pressed.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    const states: (HTMLElement['hidden'] | undefined)[] = []
    try {
      destroy = registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy
      key('ShiftLeft')
      for (let press = 0; press < 4; press++) {
        key('KeyD')
        states.push(host()?.hidden)
      }
    } finally {
      delete prototype.once
    }
    expect(states).toEqual([true, false, true, false])
  })

  it('stops working when the overlay is destroyed', () => {
    registerOverlay(fakeMeasurer().measurer, { mode: 'check' }).destroy()
    expect(host()).toBeNull()
    expect(key('KeyD')).toBe(false)
  })
})
