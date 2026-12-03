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

describe('reports', () => {
  // jsdom has no layout. To wire reports to a running clock, every text
  // element is put in the window, 100 px high at its top, and the test moves
  // performance.now(). At 60 letters per minute, the 13 letters of the page
  // take 13 s to read.
  const config = {
    readingSpeed: 60,
    reportingThreshold: 2,
    readingTimeMilestones: [2, 5],
    readingRatioMilestones: [50],
    scrollDepthMilestones: [100],
  }
  let now = 0
  let stubs: { mockRestore(): void }[]
  let reports: string[]

  /** A started measurer whose reports are logged as `type metric value` or `type seconds`. */
  const measuring = () => {
    const measurer = createMeasurer(config)
    measurer.subscribe((report) =>
      reports.push(
        report.type === 'milestone'
          ? `${report.metric} ${report.value}`
          : `summary ${report.addedReadingTime}`,
      ),
    )
    measurer.start()
    return measurer
  }

  const at = (seconds: number) => {
    now = seconds * 1000
  }

  let visibility: DocumentVisibilityState
  const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  }

  beforeEach(() => {
    now = 0
    reports = []
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    stubs = [
      spyOn(performance, 'now').mockImplementation(() => now),
      spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 0,
        width: 500,
        height: 100,
      } as DOMRect),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
    delete (document as { visibilityState?: unknown }).visibilityState
  })

  it('sends milestones once the reporting threshold is reached, in order', () => {
    const measurer = measuring()
    at(1.9)
    measurer.getMetrics()
    expect(reports).toEqual([])
    at(2)
    measurer.getMetrics()
    expect(reports).toEqual(['readingTime 2', 'scrollDepth 100'])
    at(7)
    measurer.getMetrics()
    expect(reports).toEqual([
      'readingTime 2',
      'scrollDepth 100',
      'readingTime 5',
      'readingRatio 50',
    ])
    measurer.stop()
  })

  it('stops sending to a receiver that unsubscribes', () => {
    const measurer = measuring()
    const late: string[] = []
    const unsubscribe = measurer.subscribe((report) => late.push(report.type))
    at(3)
    measurer.getMetrics()
    unsubscribe()
    measurer.stop()
    expect(late).toEqual(['milestone', 'milestone'])
    expect(reports).toContain('summary 3')
  })

  it('stop() ends the page view with a summary of the unreported reading time', () => {
    const measurer = measuring()
    at(3.5)
    measurer.stop()
    expect(reports).toEqual(['readingTime 2', 'scrollDepth 100', 'summary 3'])
    measurer.stop()
    expect(reports).toHaveLength(3)
  })

  it('stop() before the threshold sends nothing', () => {
    const measurer = measuring()
    at(1.5)
    measurer.stop()
    expect(reports).toEqual([])
  })

  it('stop() without a page view running sends nothing', () => {
    const measurer = measuring()
    at(1.5)
    measurer.stop()
    measurer.configure({ reportingThreshold: 1 })
    measurer.stop()
    expect(reports).toEqual([])
  })

  it('sends a summary on each hide, of the seconds read since the previous one', () => {
    const measurer = measuring()
    at(3.5)
    setVisibility('hidden')
    expect(reports.filter((report) => report.startsWith('summary'))).toEqual(['summary 3'])
    // Hidden time is not credited.
    at(60)
    setVisibility('visible')
    at(62)
    setVisibility('hidden')
    // A hide that adds no whole second sends nothing.
    setVisibility('visible')
    at(62.2)
    setVisibility('hidden')
    expect(reports.filter((report) => report.startsWith('summary'))).toEqual([
      'summary 3',
      'summary 2',
    ])
    expect(measurer.getMetrics().readingTime).toBeCloseTo(5.7, 9)
    measurer.stop()
  })

  it('sends a summary on pagehide, and none for the hide that follows it', () => {
    const measurer = measuring()
    at(3.5)
    window.dispatchEvent(new Event('pagehide'))
    setVisibility('hidden')
    expect(reports.filter((report) => report.startsWith('summary'))).toEqual(['summary 3'])
    measurer.stop()
  })

  it('continues the page view after a pageshow from the back/forward cache', () => {
    const measurer = measuring()
    at(3.5)
    window.dispatchEvent(new Event('pagehide'))
    setVisibility('hidden')
    at(600)
    window.dispatchEvent(new Event('pageshow'))
    setVisibility('visible')
    at(602)
    measurer.stop()
    expect(reports).toEqual([
      'readingTime 2',
      'scrollDepth 100',
      'summary 3',
      'readingTime 5',
      'summary 2',
    ])
  })

  describe('the timer', () => {
    let timers: { fire: () => void; delay: number }[]
    const fire = () => timers.at(-1)?.fire()

    beforeEach(() => {
      timers = []
      stubs.push(
        spyOn(globalThis, 'setTimeout').mockImplementation(((fire: () => void, delay: number) => {
          timers.push({ fire, delay })
          return 0
        }) as unknown as typeof setTimeout),
      )
    })

    it('is set for the reporting threshold, and emits its milestones when it fires', () => {
      const measurer = measuring()
      // The text runs out at 13 s, so the threshold at 2 s comes first.
      expect(timers.at(-1)?.delay).toBe(2000)
      at(2)
      fire()
      expect(reports).toEqual(['readingTime 2', 'scrollDepth 100'])
      // Then the reading time milestone at 5 s, before 50 % at 6.5 s.
      expect(timers.at(-1)?.delay).toBe(3000)
      measurer.stop()
    })

    it('is never set for less than 1 ms, even when rounding leaves a milestone a hair away', () => {
      // At 1100 letters per minute, 29 s of real time credits 28.999999999999996 s,
      // which performance.now() near 2^30 cannot tell apart from 29 s.
      document.body.innerHTML = `<article><p>${'a'.repeat(1000)}</p></article>`
      at(2 ** 30 / 1000)
      const measurer = createMeasurer({ reportingThreshold: 29, readingTimeMilestones: [29] })
      measurer.start()
      at(2 ** 30 / 1000 + 29)
      fire()
      expect(timers.at(-1)?.delay).toBeGreaterThanOrEqual(1)
      measurer.stop()
    })
  })

  it('re-arms every milestone in a new page view', () => {
    const measurer = measuring()
    at(3)
    measurer.stop()
    measurer.start()
    at(5)
    measurer.stop()
    expect(reports).toEqual([
      'readingTime 2',
      'scrollDepth 100',
      'summary 3',
      'readingTime 2',
      'scrollDepth 100',
      'summary 2',
    ])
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
