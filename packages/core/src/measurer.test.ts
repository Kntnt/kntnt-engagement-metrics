import { afterEach, beforeEach, describe, expect, it, type Mock, spyOn } from 'bun:test'
import { createMeasurer } from './measurer.js'

// jsdom has no layout, so these tests cover only the wiring. Everything that
// depends on positions is tested in Playwright (docs/testing-strategy.md).

class FakeResizeObserver {
  static latest: FakeResizeObserver | undefined
  readonly observed: Element[] = []
  disconnected = false
  constructor() {
    FakeResizeObserver.latest = this
  }
  observe(target: Element) {
    this.observed.push(target)
  }
  disconnect() {
    this.disconnected = true
  }
}

type AddListener = (type: string, listener: unknown, options?: AddEventListenerOptions) => void

let warn: ReturnType<typeof spyOn>
let listeners: Mock<AddListener>[]

beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: FakeResizeObserver })
  FakeResizeObserver.latest = undefined
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  // jsdom's selector engine adds listeners of its own to the window on the
  // first query. Run one before spying, so that only the measurer's count.
  document.querySelector('*')
  listeners = [
    spyOn(window, 'addEventListener') as unknown as Mock<AddListener>,
    spyOn(document, 'addEventListener') as unknown as Mock<AddListener>,
  ]
  document.body.innerHTML =
    '<article id="story"><h1 id="title">Title</h1><p id="body">Some text.</p></article>'
})

afterEach(() => {
  warn.mockRestore()
  for (const spy of listeners) spy.mockRestore()
  document.body.textContent = ''
})

/** The options of every listener the measurer added. */
const options = () => listeners.flatMap((spy) => spy.mock.calls.map((call) => call[2]))

describe('createMeasurer', () => {
  it('does not start measuring', () => {
    const measurer = createMeasurer()
    expect(measurer.isRunning).toBe(false)
    expect(options()).toEqual([])
    expect(measurer.getMetrics()).toEqual({ readingTime: 0, readingRatio: 0, scrollDepth: 0 })
  })

  it('validates its config', () => {
    const measurer = createMeasurer({ readingSpeed: -1, readingZone: 0.5 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(measurer.inspect().config).toMatchObject({ readingSpeed: 1100, readingZone: 0.5 })
  })
})

describe('start', () => {
  it('starts a page view with every listener passive and tied to one signal', () => {
    const measurer = createMeasurer()
    measurer.start()
    expect(measurer.isRunning).toBe(true)
    const added = options()
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((option) => option?.passive === true)).toBe(true)
    expect(new Set(added.map((option) => option?.signal)).size).toBe(1)
    measurer.stop()
  })

  it('observes the sizes of the document, the root and the text', () => {
    const measurer = createMeasurer()
    measurer.start()
    const ids = FakeResizeObserver.latest?.observed.map((node) => node.id || node.nodeName)
    expect(ids).toEqual(['HTML', 'story', 'title', 'body'])
    measurer.stop()
  })

  it('does nothing when a page view is already running', () => {
    const measurer = createMeasurer()
    measurer.start()
    const count = options().length
    measurer.start()
    expect(options().length).toBe(count)
    measurer.stop()
  })

  it('without text registers nothing and reports why, with one warning', () => {
    document.body.innerHTML = '<article><div>No text elements</div></article>'
    const measurer = createMeasurer()
    measurer.start()
    expect(options()).toEqual([])
    expect(FakeResizeObserver.latest).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(measurer.inspect()).toMatchObject({ clock: 'stopped', stoppedBy: 'no-text' })
    expect(measurer.getMetrics()).toEqual({ readingTime: 0, readingRatio: 0, scrollDepth: 0 })
  })
})

describe('stop', () => {
  it('removes every listener and observer', () => {
    const measurer = createMeasurer()
    measurer.start()
    measurer.stop()
    expect(measurer.isRunning).toBe(false)
    expect(options().every((option) => option?.signal?.aborted)).toBe(true)
    expect(FakeResizeObserver.latest?.disconnected).toBe(true)
  })

  it('lets a new page view start', () => {
    const measurer = createMeasurer()
    measurer.start()
    measurer.stop()
    measurer.start()
    expect(measurer.isRunning).toBe(true)
    measurer.stop()
  })
})

describe('configure', () => {
  it('changes settings, and an invalid one keeps its current value with a warning', () => {
    const measurer = createMeasurer({ readingSpeed: 900 })
    measurer.start()
    measurer.configure({ readingSpeed: 0, readingZone: 0.5 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(measurer.inspect().config).toMatchObject({ readingSpeed: 900, readingZone: 0.5 })
    measurer.stop()
  })
})

describe('inspect', () => {
  it('lists the text with its letters and credit, frozen', () => {
    const measurer = createMeasurer()
    measurer.start()
    const inspection = measurer.inspect()
    expect(inspection.text.map((text) => [text.node.id, text.letters, text.credited])).toEqual([
      ['title', 5, []],
      ['body', 8, []],
    ])
    expect(inspection.letters).toEqual({ total: 13, credited: 0 })
    expect(inspection.covered).toEqual([])
    expect(Object.isFrozen(inspection)).toBe(true)
    expect(Object.isFrozen(inspection.text[0])).toBe(true)
    expect(Object.isFrozen(inspection.metrics)).toBe(true)
    measurer.stop()
  })
})

describe('presence', () => {
  const activity = [
    'wheel',
    'pointermove',
    'pointerdown',
    'keydown',
    'touchstart',
    'selectionchange',
  ]
  const sorted = (types: string[]) => [...types].sort()

  let focus: ReturnType<typeof spyOn>
  let removed: Mock<AddListener>

  beforeEach(() => {
    focus = spyOn(document, 'hasFocus').mockReturnValue(true)
    removed = spyOn(document, 'removeEventListener') as unknown as Mock<AddListener>
  })

  afterEach(() => {
    focus.mockRestore()
    removed.mockRestore()
  })

  /** The types of the activity listeners added to, or removed from, the document. */
  const types = (spy: Mock<AddListener> | undefined) =>
    (spy?.mock.calls ?? []).map((call) => call[0]).filter((type) => activity.includes(type))

  const blur = () => window.dispatchEvent(new Event('blur'))

  it('listens for activity only after the window loses focus', () => {
    const measurer = createMeasurer()
    measurer.start()
    // jsdom has no layout, so the zone is empty while the visitor is present.
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    expect(types(listeners[1])).toEqual([])
    blur()
    expect(measurer.inspect().stoppedBy).toBe('absent')
    expect(sorted(types(listeners[1]))).toEqual(sorted(activity))
    measurer.stop()
  })

  it.each(activity)('makes the visitor present again on %s, and stops listening', (type) => {
    const measurer = createMeasurer()
    measurer.start()
    blur()
    document.dispatchEvent(new Event(type))
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    expect(sorted(types(removed))).toEqual(sorted(activity))
    measurer.stop()
  })

  it('makes the visitor present again when the window regains focus', () => {
    const measurer = createMeasurer()
    measurer.start()
    blur()
    window.dispatchEvent(new Event('focus'))
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    expect(sorted(types(removed))).toEqual(sorted(activity))
    measurer.stop()
  })

  it('makes the visitor present again on a scroll in the unfocused window', () => {
    const measurer = createMeasurer()
    measurer.start()
    blur()
    window.dispatchEvent(new Event('scroll'))
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    expect(sorted(types(removed))).toEqual(sorted(activity))
    measurer.stop()
  })

  it('starts absent in a window without focus, until the visitor uses the page', () => {
    focus.mockReturnValue(false)
    const measurer = createMeasurer()
    measurer.start()
    expect(measurer.inspect().stoppedBy).toBe('absent')
    document.dispatchEvent(new Event('pointermove'))
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    measurer.stop()
  })
})
