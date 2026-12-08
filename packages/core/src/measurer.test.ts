import { afterEach, beforeEach, describe, expect, it, type Mock, mock, spyOn } from 'bun:test'
import { createMeasurer } from './measurer.js'
import type { Config, Measurer, Report } from './types.js'
import { takeCaught } from './warn.js'

// jsdom has no layout, so these tests cover only the wiring. Everything that
// depends on positions is tested in Playwright (docs/testing-strategy.md).

/** Observes as a browser's observer does: until it is disconnected, which forgets every target. */
class FakeResizeObserver {
  static latest: FakeResizeObserver | undefined
  readonly observed: Element[] = []
  disconnected = false
  readonly #callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback
    FakeResizeObserver.latest = this
  }
  /**
   * Reports the border box of each element it watches, as the browser does
   * once a frame while sizes change, and in the first frame after observe()
   * with every element it began to watch, changed or not, while it observes
   * anything. Each size is the element's box as jsdom, or a test's stub,
   * gives it.
   */
  report() {
    if (!this.observed.length) return
    const entries = this.observed.map((target) => {
      const { width, height } = target.getBoundingClientRect()
      return { target, borderBoxSize: [{ inlineSize: width, blockSize: height }] }
    })
    this.#callback(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver)
  }
  observe(target: Element) {
    this.observed.push(target)
  }
  disconnect() {
    this.disconnected = true
    this.observed.length = 0
  }
}

/**
 * Counts the intersection observers created. The core needs none: whether
 * text is in sight is decided only when the geometry is measured (ADR-0016).
 */
class FakeIntersectionObserver {
  static created = 0
  constructor() {
    FakeIntersectionObserver.created++
  }
  observe() {}
  disconnect() {}
}

type AddListener = (type: string, listener: unknown, options?: AddEventListenerOptions) => void

/** A box in window coordinates, as getBoundingClientRect() gives it. */
const rect = (top: number, height: number, left: number, width: number) =>
  ({ top, height, left, width, bottom: top + height, right: left + width }) as DOMRect

let warn: ReturnType<typeof spyOn>
let listeners: Mock<AddListener>[]

beforeEach(() => {
  Object.assign(globalThis, {
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
  })
  FakeResizeObserver.latest = undefined
  FakeIntersectionObserver.created = 0
  warn = spyOn(console, 'warn').mockImplementation(() => {})
  // jsdom's selector engine adds listeners of its own to the window on the
  // first query. Run one before spying, so that only the measurer's count.
  document.querySelector('*')
  listeners = [
    spyOn(window, 'addEventListener') as unknown as Mock<AddListener>,
    spyOn(Document.prototype, 'addEventListener') as unknown as Mock<AddListener>,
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

/**
 * Mocks performance.now() and the page's visibility for the tests of the
 * describe block that calls it, and captures the single timer, so that a
 * test moves mocked time on and the timer fires when it is due.
 */
function mockTime() {
  const time = {
    now: 0,
    visibility: 'visible' as DocumentVisibilityState,
    /** The single timer's callback, and the delay it was last set with. */
    timer: undefined as (() => void) | undefined,
    delay: undefined as number | undefined,
    /** When the timer is due, or undefined while none is set. */
    fireAt: undefined as number | undefined,
    /** Moves mocked time on to `end`, firing the timer whenever it is due, as a browser does. */
    runUntil(end: number) {
      while (time.fireAt !== undefined && time.fireAt <= end) {
        time.now = time.fireAt
        time.fireAt = undefined
        time.timer?.()
      }
      time.now = end
    },
  }
  let stubs: { mockRestore(): void }[]

  beforeEach(() => {
    Object.assign(time, {
      now: 0,
      visibility: 'visible',
      timer: undefined,
      delay: undefined,
      fireAt: undefined,
    })
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => time.visibility,
    })
    stubs = [
      spyOn(performance, 'now').mockImplementation(() => time.now),
      spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms: number) => {
        Object.assign(time, { timer: callback, delay: ms, fireAt: time.now + ms })
        return 0
      }) as unknown as typeof setTimeout),
      spyOn(globalThis, 'clearTimeout').mockImplementation(() => {
        time.fireAt = undefined
      }),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
  })

  return time
}

describe('createMeasurer', () => {
  it('does not start measuring', () => {
    const measurer = createMeasurer()
    expect(measurer.isRunning).toBe(false)
    expect(options()).toEqual([])
    expect(measurer.getMetrics()).toEqual({ readingTime: 0, readingRatio: 0, scrollDepth: 0 })
  })

  it('validates its config', () => {
    const measurer = createMeasurer({ readingSpeed: -1, readingZone: [0.2, 0.9] })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(measurer.inspect().config).toMatchObject({ readingSpeed: 1100, readingZone: [0.2, 0.9] })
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

  it('watches neither sight nor transitions, for only a measurement decides what is in sight', () => {
    const measurer = createMeasurer()
    measurer.start()
    expect(FakeIntersectionObserver.created).toBe(0)
    const types = listeners.flatMap((spy) => spy.mock.calls.map((call) => call[0]))
    expect(types.filter((type) => type.startsWith('transition'))).toEqual([])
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

describe('start while the document is loading', () => {
  let readyState: DocumentReadyState

  beforeEach(() => {
    readyState = 'loading'
    Object.defineProperty(Document.prototype, 'readyState', {
      configurable: true,
      get: () => readyState,
    })
  })

  const parsed = () => {
    readyState = 'interactive'
    document.dispatchEvent(new Event('DOMContentLoaded'))
  }

  it('waits for the document to be parsed, so that all of the text is found', () => {
    const measurer = createMeasurer()
    measurer.start()
    measurer.start()
    expect(measurer.isRunning).toBe(false)
    document
      .querySelector('article')
      ?.append(
        Object.assign(document.createElement('p'), { id: 'late', textContent: 'More text.' }),
      )
    parsed()
    expect(measurer.isRunning).toBe(true)
    expect(measurer.inspect().text.map(({ node }) => node.id)).toEqual(['title', 'body', 'late'])
    measurer.stop()
  })

  it('is cancelled by stop(), and the wait is a listener tied to a signal', () => {
    const measurer = createMeasurer()
    measurer.start()
    expect(options().map((option) => option?.signal?.aborted)).toEqual([false])
    measurer.stop()
    expect(options().map((option) => option?.signal?.aborted)).toEqual([true])
    parsed()
    expect(measurer.isRunning).toBe(false)
  })
})

describe('start in an older browser (ADR-0005)', () => {
  /** Starts a measurer with `api` removed from `owner`, and puts it back after. */
  const startWithout = (owner: object, api: string) => {
    const saved = Object.getOwnPropertyDescriptor(owner, api)
    delete (owner as Record<string, unknown>)[api]
    try {
      const measurer = createMeasurer()
      expect(() => measurer.start()).not.toThrow()
      return measurer
    } finally {
      if (saved) Object.defineProperty(owner, api, saved)
    }
  }

  it('creates and configures a measurer with settings, raising nothing, without Object.hasOwn', () => {
    // Object.hasOwn is younger than the APIs the core needs to start, so a
    // browser without it never starts measuring, but it parses the ESM
    // entry, and creates the measurer that a site's own script asks for.
    const saved = Object.getOwnPropertyDescriptor(Object, 'hasOwn')
    delete (Object as unknown as Record<string, unknown>).hasOwn
    try {
      expect(() =>
        createMeasurer({ readingSpeed: 1000 }).configure({ observe: true }),
      ).not.toThrow()
    } finally {
      if (saved) Object.defineProperty(Object, 'hasOwn', saved)
    }
  })

  for (const [name, owner, api] of [
    ['ResizeObserver', globalThis, 'ResizeObserver'],
    ['Intl.Segmenter', Intl, 'Segmenter'],
    ['Element.checkVisibility', window.Element.prototype, 'checkVisibility'],
  ] as const) {
    it(`measures nothing, registers nothing and warns of nothing without ${name}`, () => {
      const measurer = startWithout(owner, api)
      expect(measurer.isRunning).toBe(false)
      expect(options()).toEqual([])
      expect(FakeResizeObserver.latest).toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
      expect(measurer.getMetrics()).toEqual({ readingTime: 0, readingRatio: 0, scrollDepth: 0 })
    })
  }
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
    measurer.configure({ readingSpeed: 0, readingZone: [0.2, 0.9] })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(measurer.inspect().config).toMatchObject({ readingSpeed: 900, readingZone: [0.2, 0.9] })
    measurer.stop()
  })
})

describe('reports', () => {
  // jsdom has no layout. To wire reports to a running clock, the text
  // elements are put in the window one below the other, 100 px high each,
  // and the test moves performance.now(). elementFromPoint, which jsdom
  // lacks, answers from the same boxes, so that the covered-text check finds
  // every element at its own points. At 60 letters per minute, the 13
  // letters of the page take 13 s to read.
  const config = {
    readingSpeed: 60,
    reportingThreshold: 2,
    readingTimeMilestones: [2, 5],
    readingRatioMilestones: [50],
    scrollDepthMilestones: [100],
    // Late enough that only the milestones set the timer.
    coverageInterval: 60_000,
  }
  let now = 0
  let stubs: { mockRestore(): void }[]
  let reports: string[]

  /** Logs a report as `metric value` or `summary seconds`. */
  const log = (report: Report) =>
    reports.push(
      report.type === 'milestone'
        ? `${report.metric} ${report.value}`
        : `summary ${report.addedReadingTime}`,
    )

  /** A started measurer whose reports are logged. */
  const measuring = () => {
    const measurer = createMeasurer(config)
    measurer.subscribe(log)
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
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    const texts = () => [...document.querySelectorAll('h1, p')]
    Document.prototype.elementFromPoint = (_x: number, y: number) =>
      texts()[Math.floor(y / 100)] ?? document.body
    stubs = [
      // Present from the start, as jsdom's window has no focus.
      spyOn(Document.prototype, 'hasFocus').mockReturnValue(true),
      spyOn(performance, 'now').mockImplementation(() => now),
      spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const top = Math.max(texts().indexOf(this), 0) * 100
        return rect(top, 100, 0, 500)
      }),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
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

  it('ignores a receiver that is not a function: the others get every report, and stop() and reset() work', () => {
    // A site's script that passes an option it left out, before the add-ons
    // subscribe or after them.
    for (const first of [true, false]) {
      reports = []
      warn.mockClear()
      const events: string[] = []
      const listener = (event: Event) => events.push(event.type)
      document.addEventListener('kntnt-engagement-metrics:summary', listener)
      const measurer = createMeasurer(config)
      try {
        const missing = undefined as unknown as Parameters<Measurer['subscribe']>[0]
        if (first) measurer.subscribe(missing)
        measurer.subscribe(log)
        if (!first) measurer.subscribe(missing)
        measurer.start()
        at(3.5)
        expect(() => measurer.stop()).not.toThrow()
        expect(measurer.isRunning).toBe(false)
        expect(reports).toEqual(['readingTime 2', 'scrollDepth 100', 'summary 3'])
        expect(events).toEqual(['kntnt-engagement-metrics:summary'])
        expect(warn).toHaveBeenCalledTimes(1)
        // reset() ends a page view that has a summary due, and starts a new one.
        measurer.start()
        at(6)
        expect(() => measurer.reset()).not.toThrow()
        expect(measurer.isRunning).toBe(true)
        expect(measurer.getMetrics().readingTime).toBe(0)
        expect(reports.slice(3)).toEqual(['readingTime 2', 'scrollDepth 100', 'summary 2'])
        expect(events).toHaveLength(2)
      } finally {
        // Stopped also when an assertion fails, so that its listeners and
        // timer cannot fail the tests after it.
        measurer.stop()
        document.removeEventListener('kntnt-engagement-metrics:summary', listener)
        now = 0
      }
    }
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

  describe('the end of a page view', () => {
    const types = ['milestone', 'summary', 'end'].map((kind) => `kntnt-engagement-metrics:${kind}`)
    let heard: Event[]
    const hear = (event: Event) => heard.push(event)
    /** The core's DOM events heard on document, by type and in order. */
    const heardTypes = () =>
      heard.map((event) => event.type.replace('kntnt-engagement-metrics:', ''))

    beforeEach(() => {
      heard = []
      for (const type of types) document.addEventListener(type, hear)
    })

    afterEach(() => {
      for (const type of types) document.removeEventListener(type, hear)
    })

    it('stop() dispatches an end event on document after the summary, which no receiver gets', () => {
      const measurer = measuring()
      at(3.5)
      measurer.stop()
      expect(heardTypes()).toEqual(['milestone', 'milestone', 'summary', 'end'])
      expect(reports).toEqual(['readingTime 2', 'scrollDepth 100', 'summary 3'])
      const end = heard.at(-1) as CustomEvent
      expect(end.detail ?? null).toBeNull()
      expect(end.bubbles).toBe(false)
      expect(end.cancelable).toBe(false)
    })

    it('stop() dispatches it also before the threshold, when there is nothing to report', () => {
      const measurer = measuring()
      at(1.5)
      measurer.stop()
      expect(heardTypes()).toEqual(['end'])
    })

    it('reset() dispatches it once the old page view has ended, before the new one starts', () => {
      const measurer = measuring()
      let running: boolean | undefined
      document.addEventListener(
        'kntnt-engagement-metrics:end',
        () => {
          running = measurer.isRunning
        },
        { once: true },
      )
      at(3.5)
      measurer.reset()
      expect(heardTypes()).toEqual(['milestone', 'milestone', 'summary', 'end'])
      expect(running).toBe(false)
      expect(measurer.isRunning).toBe(true)
      measurer.stop()
      expect(heardTypes().filter((type) => type === 'end')).toHaveLength(2)
    })

    it('is not dispatched without a page view running', () => {
      const measurer = createMeasurer(config)
      measurer.stop()
      measurer.start()
      measurer.stop()
      measurer.stop()
      expect(heardTypes()).toEqual(['end'])
      // Started without text, no page view runs.
      document.body.innerHTML = '<article><div>No text elements</div></article>'
      measurer.start()
      measurer.stop()
      expect(heardTypes()).toEqual(['end'])
    })

    it('is not dispatched when the page is hidden or left', () => {
      const measurer = measuring()
      at(3.5)
      setVisibility('hidden')
      window.dispatchEvent(new Event('pagehide'))
      expect(heardTypes()).not.toContain('end')
      measurer.stop()
    })

    for (const call of ['stop', 'reset'] as const) {
      it(`ends each page view once, after its summary, when a receiver of the summary calls ${call}()`, () => {
        const measurer = measuring()
        measurer.subscribe((report) => {
          if (report.type === 'summary') measurer[call]()
        })
        at(3.5)
        measurer.stop()
        // The summary reaches document before the end of its page view. A
        // reset() starts a page view, which the outer stop() then ends.
        const ends = call === 'reset' ? ['end', 'end'] : ['end']
        expect(heardTypes()).toEqual(['milestone', 'milestone', 'summary', ...ends])
      })
    }

    for (const call of ['stop', 'reset'] as const) {
      it(`emits no milestone after a receiver of one calls ${call}(), and ends the page view last`, () => {
        const measurer = measuring()
        measurer.subscribe((report) => {
          if (report.type === 'milestone' && report.metric === 'readingTime') measurer[call]()
        })
        at(3.5)
        // Reaches the reading time milestone and the scroll depth one at once.
        measurer.getMetrics()
        // The milestone being delivered reaches every receiver and document,
        // and the summary that the receiver's call emits comes first. The
        // scroll depth milestone of the ended page view is not emitted.
        expect(reports).toEqual(['readingTime 2', 'summary 3'])
        expect(heardTypes()).toEqual(['summary', 'milestone', 'end'])
        expect(measurer.isRunning).toBe(call === 'reset')
        measurer.stop()
      })
    }

    for (const call of ['stop', 'reset'] as const) {
      it(`ends the page view before ${call}() returns to a receiver of a report, once the report has reached the receivers and listeners after it`, () => {
        const measurer = measuring()
        // What document had heard when the call returned to the receiver,
        // where a single-page app goes on to show its next view.
        let returned: string[] | undefined
        measurer.subscribe((report) => {
          if (report.type !== 'milestone' || report.metric !== 'readingTime') return
          measurer[call]()
          returned = heardTypes()
        })
        // An add-on's receiver, subscribed after the site's.
        const later: string[] = []
        measurer.subscribe((report) => later.push(report.type))
        at(3.5)
        try {
          measurer.getMetrics()
        } finally {
          measurer.stop()
        }
        expect(returned).toEqual(['summary', 'milestone', 'end'])
        expect(later).toEqual(['summary', 'milestone'])
      })
    }

    /**
     * Runs `act` with a site's listener of `kind` that calls `call()` on the
     * first report of that kind, added before an add-on's listener, as an
     * inline script above the add-on's script tag adds it.
     *
     * @returns The events the add-on's listener heard by the time the call
     *   returned to the site's listener, and in all.
     */
    const listening = (
      measurer: Measurer,
      kind: 'milestone' | 'summary',
      call: 'stop' | 'reset',
      act: () => void,
    ) => {
      const addOn: string[] = []
      let returned: string[] | undefined
      const ending = () => {
        if (returned) return
        measurer[call]()
        returned = [...addOn]
      }
      const later = (event: Event) =>
        addOn.push(event.type.replace('kntnt-engagement-metrics:', ''))
      document.addEventListener(`kntnt-engagement-metrics:${kind}`, ending)
      for (const type of types) document.addEventListener(type, later)
      try {
        act()
      } finally {
        measurer.stop()
        document.removeEventListener(`kntnt-engagement-metrics:${kind}`, ending)
        for (const type of types) document.removeEventListener(type, later)
      }
      return { returned, addOn }
    }

    for (const call of ['stop', 'reset'] as const) {
      it(`ends the page view before ${call}() returns to a listener of its summary, and the listeners after it never hear that summary`, () => {
        const measurer = measuring()
        const { returned, addOn } = listening(measurer, 'summary', call, () => {
          at(3.5)
          measurer.stop()
        })
        // The listener's call ends the page view at once. The add-on's
        // listener, which comes after it, would otherwise hear the summary
        // after the end, or the end after the listener had gone on to the
        // next view. A reset() starts a page view, which the outer stop()
        // then ends.
        const ends = call === 'reset' ? ['end', 'end'] : ['end']
        expect(returned).toEqual(['milestone', 'milestone', 'end'])
        expect(addOn).toEqual(['milestone', 'milestone', ...ends])
        expect(heardTypes()).toEqual(['milestone', 'milestone', 'summary', ...ends])
      })
    }

    it('ends the page view before reset() returns to a listener of a milestone, after the summary, and the listeners after it never hear that milestone', () => {
      const measurer = measuring()
      const { returned, addOn } = listening(measurer, 'milestone', 'reset', () => {
        at(3.5)
        measurer.getMetrics()
      })
      // The summary that reset() emits is a report of its own, which reaches
      // every listener. The scroll depth milestone, reached with the reading
      // time one, belongs to the ended page view and is not emitted.
      expect(returned).toEqual(['summary', 'end'])
      expect(addOn).toEqual(['summary', 'end', 'end'])
      expect(heardTypes()).toEqual(['milestone', 'summary', 'end', 'end'])
    })

    it('neither bubbles nor can be cancelled, also with bubbles and cancelable on Object.prototype', () => {
      const prototype = Object.prototype as Record<string, unknown>
      const escaped: string[] = []
      const reached = (event: Event) => escaped.push(event.type)
      window.addEventListener('kntnt-engagement-metrics:end', reached)
      prototype.bubbles = true
      prototype.cancelable = true
      try {
        measuring().stop()
      } finally {
        delete prototype.bubbles
        delete prototype.cancelable
        window.removeEventListener('kntnt-engagement-metrics:end', reached)
      }
      const end = heard.at(-1) as Event
      expect(end.type).toBe('kntnt-engagement-metrics:end')
      expect(end.bubbles).toBe(false)
      expect(end.cancelable).toBe(false)
      expect(escaped).toEqual([])
    })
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

  it('sends a summary on each hide also with a once on Object.prototype', () => {
    // The browser reads the members of a listener's options through the
    // prototype chain, and a once there would remove every listener after
    // its first event.
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    let measurer: Measurer | undefined
    try {
      measurer = measuring()
      at(3.5)
      setVisibility('hidden')
      setVisibility('visible')
      at(6)
      setVisibility('hidden')
    } finally {
      delete prototype.once
    }
    measurer?.stop()
    expect(reports.filter((report) => report.startsWith('summary'))).toEqual([
      'summary 3',
      'summary 3',
    ])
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

    it('follows the reading ratio milestone when text opens or closes', () => {
      // The body holds a part of 13 letters that is rendered only while it is
      // open. Without reading time milestones, 50 % comes next.
      document.body.innerHTML =
        '<article id="story"><h1 id="title">Title</h1>' +
        '<p id="body">Some text.<span class="answer"> Thirteen words.</span></p></article>'
      let opened = false
      stubs.push(
        spyOn(Element.prototype, 'checkVisibility').mockImplementation(function (this: Element) {
          return opened || !this.matches('.answer')
        }),
      )
      const measurer = createMeasurer({ ...config, readingTimeMilestones: [] })
      measurer.start()
      at(2)
      fire()
      // 2 of 13 rendered letters are credited, and 50 % is 4.5 letters away.
      expect(timers.at(-1)?.delay).toBe(4500)
      opened = true
      window.dispatchEvent(new Event('resize'))
      // Now 50 % of 26 letters is 11 letters away.
      expect(timers.at(-1)?.delay).toBe(11_000)
      opened = false
      window.dispatchEvent(new Event('resize'))
      expect(timers.at(-1)?.delay).toBe(4500)
      measurer.stop()
    })

    it('is not set for a reading ratio milestone already emitted when the ratio falls', () => {
      // The 13 rendered letters are credited, and 50 % and 75 % emitted. Then
      // a part of 13 letters opens, and the ratio falls to 50 %.
      document.body.innerHTML =
        '<article id="story"><h1 id="title">Title</h1>' +
        '<p id="body">Some text.<span class="answer"> Thirteen words.</span></p></article>'
      let opened = false
      stubs.push(
        spyOn(Element.prototype, 'checkVisibility').mockImplementation(function (this: Element) {
          return opened || !this.matches('.answer')
        }),
      )
      const measurer = createMeasurer({ ...config, readingRatioMilestones: [50, 75] })
      measurer.subscribe((report) => {
        if (report.type === 'milestone') reports.push(`${report.metric} ${report.value}`)
      })
      measurer.start()
      at(13)
      measurer.getMetrics()
      expect(reports).toContain('readingRatio 75')
      opened = true
      window.dispatchEvent(new Event('resize'))
      expect(measurer.getMetrics().readingRatio).toBe(0.5)
      // 75 % is 6.5 letters away, but was emitted, so the timer waits for
      // the 13 letters of the part to run out.
      expect(timers.at(-1)?.delay).toBe(13_000)
      measurer.stop()
    })

    it('credits all the text, and emits a reading ratio milestone of 100, when rounding leaves a hair', () => {
      // At 600 letters per minute the threshold at 2 s credits 20 of the 117
      // letters. The timer is then set for the other 97, at 9700 ms, which
      // credit 96.99999999999999 letters.
      document.body.innerHTML = `<article><p>${'a'.repeat(117)}</p></article>`
      const measurer = createMeasurer({
        ...config,
        readingSpeed: 600,
        readingTimeMilestones: [],
        readingRatioMilestones: [100],
        scrollDepthMilestones: [],
      })
      measurer.subscribe((report) => {
        if (report.type === 'milestone') reports.push(`${report.metric} ${report.value}`)
      })
      /** Lets the time pass until the timer is due, and fires it. */
      const wait = () => {
        now += timers.at(-1)?.delay ?? 0
        fire()
      }
      measurer.start()
      wait()
      expect(timers.at(-1)?.delay).toBe(9700)
      wait()
      const inspection = measurer.inspect()
      expect(inspection.text[0]?.credited).toEqual([[0, 1]])
      expect(inspection.stoppedBy).toBe('zone-empty')
      expect(inspection.metrics.readingRatio).toBe(1)
      expect(reports).toEqual(['readingRatio 100'])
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

  it('counts the same rendered text on both sides of the ratio and in inspect()', () => {
    // The body's part of 13 letters is credited, then closed: its credit waits.
    document.body.innerHTML =
      '<article id="story"><h1 id="title">Title</h1>' +
      '<p id="body">Some text.<span class="answer"> Thirteen words.</span></p></article>'
    let opened = true
    stubs.push(
      spyOn(Element.prototype, 'checkVisibility').mockImplementation(function (this: Element) {
        return opened || !this.matches('.answer')
      }),
    )
    const measurer = measuring()
    at(60)
    expect(measurer.inspect().letters).toEqual({ total: 26, credited: 26 })
    opened = false
    window.dispatchEvent(new Event('resize'))
    expect(measurer.inspect().letters).toEqual({ total: 13, credited: 13 })
    expect(measurer.getMetrics().readingRatio).toBe(1)
    measurer.stop()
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
    // jsdom has no layout, and text with no height has no rendered letters
    // (ADR-0016), so each element is given one. Below the window, it needs
    // no covered-text check, which jsdom could not answer.
    const boxes = spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      rect(10_000, 100, 0, 500),
    )
    const measurer = createMeasurer()
    measurer.start()
    boxes.mockRestore()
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
    focus = spyOn(Document.prototype, 'hasFocus').mockReturnValue(true)
    removed = spyOn(Document.prototype, 'removeEventListener') as unknown as Mock<AddListener>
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

  it('follows each blur, focus and activity also with a once on Object.prototype', () => {
    const prototype = Object.prototype as Record<string, unknown>
    prototype.once = true
    const states: (string | null)[] = []
    const measurer = createMeasurer()
    try {
      measurer.start()
      for (const event of ['blur', 'focus', 'blur', 'focus', 'blur']) {
        window.dispatchEvent(new Event(event))
        states.push(measurer.inspect().stoppedBy)
      }
      document.dispatchEvent(new Event('pointermove'))
      states.push(measurer.inspect().stoppedBy)
    } finally {
      delete prototype.once
    }
    measurer.stop()
    expect(states).toEqual(['absent', 'zone-empty', 'absent', 'zone-empty', 'absent', 'zone-empty'])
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

describe('covered text', () => {
  // jsdom has neither layout nor hit testing. The title is put at 100–140 in
  // the window and the body at 160–260, and elementFromPoint answers from
  // those boxes and from a banner over 0–150 while it is shown. The page
  // cannot scroll, so the zone is the whole window. At 60 letters per minute,
  // a letter a second, the 8 letters of the body last 8 s.
  const boxes: Record<string, [number, number]> = { title: [100, 140], body: [160, 260] }
  let banner: boolean
  const time = mockTime()
  let scrollY: number
  const windowScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY') as PropertyDescriptor
  let stubs: { mockRestore(): void }[]
  const hit = mock((_x: number, y: number): Element | null => {
    if (banner && y < 150) return document.getElementById('banner')
    for (const [id, [top, bottom]] of Object.entries(boxes)) {
      if (y >= top && y < bottom) return document.getElementById(id)
    }
    return document.body
  })

  beforeEach(() => {
    banner = true
    scrollY = 0
    hit.mockClear()
    document.body.appendChild(document.createElement('div')).id = 'banner'
    Document.prototype.elementFromPoint = hit
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY })
    stubs = [
      spyOn(Document.prototype, 'hasFocus').mockReturnValue(true),
      spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const [top, bottom] = boxes[this.id] ?? [0, 0]
        return rect(top, bottom - top, 200, 600)
      }),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
    Object.defineProperty(window, 'scrollY', windowScrollY)
  })

  const { runUntil } = time

  /** Scroll events at the times and positions given, as `[ms, scrollY]`. */
  const scroll = (...steps: [number, number][]) => {
    for (const [at, y] of steps) {
      runUntil(at)
      scrollY = y
      window.dispatchEvent(new Event('scroll'))
    }
  }

  const measuring = () => {
    const measurer = createMeasurer({ readingSpeed: 60 })
    measurer.start()
    return measurer
  }

  /** The credited shares of the title and the body, rounded. */
  const credited = (measurer: ReturnType<typeof createMeasurer>) =>
    measurer
      .inspect()
      .text.map((text) => text.credited.map((part) => part.map((n) => Math.round(n * 1e6) / 1e6)))

  it('checks at start, and lists the covered strips in inspect(), frozen', () => {
    const measurer = measuring()
    const { covered } = measurer.inspect()
    expect(covered).toEqual([[100, 140]])
    expect(Object.isFrozen(covered)).toBe(true)
    expect(Object.isFrozen(covered[0])).toBe(true)
    measurer.stop()
  })

  it('checks again every coverageInterval while the clock runs, settling first', () => {
    const measurer = measuring()
    // The body lasts 8 s, so the timer is set for the check at 3 s.
    expect(time.delay).toBe(3000)
    banner = false
    time.now = 2999
    expect(measurer.inspect().covered).toEqual([[100, 140]])
    time.now = 3000
    time.timer?.()
    expect(measurer.inspect().covered).toEqual([])
    // The 3 s before the check went to the body, because the title was
    // covered until then. The time after it goes to the title, which
    // comes first.
    time.now = 5000
    expect(credited(measurer)).toEqual([[[0, 0.4]], [[0, 0.375]]])
    measurer.stop()
  })

  it('keeps crediting as before after a check that finds the same strips', () => {
    const measurer = measuring()
    // The check at 3 s finds the banner still over the title.
    time.now = 3000
    time.timer?.()
    expect(measurer.inspect().covered).toEqual([[100, 140]])
    expect(measurer.inspect().stoppedBy).toBeNull()
    // So the time goes on to the body alone, a letter a second.
    time.now = 5000
    expect(credited(measurer)).toEqual([[], [[0, 0.625]]])
    measurer.stop()
  })

  it('checks every coverageInterval while covered text is all that stops the clock', () => {
    const measurer = measuring()
    // The timer fires when due, as in a browser. The checks at 3 and 6 s
    // find the banner still open, and the body runs out at 8 s. The title is
    // all the zone has left, and it is covered.
    while (time.now < 8000) {
      time.now += time.delay ?? 1
      time.timer?.()
    }
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    // So the timer is set for the next check, at 9 s.
    expect(time.delay).toBe(1000)
    // The banner closes without a scroll, and the check finds the title.
    banner = false
    time.now = 9000
    time.timer?.()
    expect(measurer.inspect().covered).toEqual([])
    time.now = 11_000
    expect(credited(measurer)).toEqual([[[0, 0.4]], [[0, 1]]])
    measurer.stop()
  })

  it('sets the timer no further ahead than a browser can, and reaches a far check in steps', () => {
    // A browser takes the delay as a 32-bit integer, and fires a longer one,
    // which wraps around, at once: the timer would find nothing due and be
    // set again, without end.
    const longest = 2 ** 31 - 1
    const measurer = createMeasurer({ readingSpeed: 60, coverageInterval: 3e9 })
    measurer.start()
    // The body runs out at 8 s, and the covered title is all that is left.
    runUntil(8000)
    expect(measurer.inspect().stoppedBy).toBe('zone-empty')
    expect(time.delay).toBe(longest)
    hit.mockClear()
    // Fired when due, it checks nothing yet, and waits for the rest.
    runUntil(8000 + longest)
    expect(hit).not.toHaveBeenCalled()
    expect(time.delay).toBe(3e9 - 8000 - longest)
    runUntil(3e9)
    expect(hit).toHaveBeenCalled()
    measurer.stop()
  })

  it('runs a due check from the timer only, never from a handler, getMetrics() or inspect()', () => {
    const measurer = measuring()
    // The timer is set for the check at 3 s, but has not fired yet.
    expect(time.delay).toBe(3000)
    hit.mockClear()
    time.now = 3500
    measurer.getMetrics()
    measurer.inspect()
    // A slow scroll, which settles at its second speed sample.
    window.dispatchEvent(new Event('scroll'))
    time.now = 3800
    window.dispatchEvent(new Event('scroll'))
    // The window regains focus, and the page is shown again.
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(hit).not.toHaveBeenCalled()
    time.timer?.()
    expect(hit).toHaveBeenCalled()
    measurer.stop()
  })

  it('does not check on its own while the clock is stopped for any other reason', () => {
    const measurer = measuring()
    window.dispatchEvent(new Event('blur'))
    expect(measurer.inspect().stoppedBy).toBe('absent')
    hit.mockClear()
    time.now = 60_000
    measurer.getMetrics()
    expect(hit).not.toHaveBeenCalled()
    measurer.stop()
  })

  it('checks when a scroll ends and when the window changes size, also while stopped', () => {
    const measurer = measuring()
    window.dispatchEvent(new Event('blur'))
    banner = false
    window.dispatchEvent(new Event('scrollend'))
    expect(measurer.inspect().covered).toEqual([])
    banner = true
    window.dispatchEvent(new Event('resize'))
    expect(measurer.inspect().covered).toEqual([[100, 140]])
    measurer.stop()
  })

  // 100 px down and back up in steps of 200 ms is 500 px/s, a fast scroll at
  // the default scrollSpeed of 400. It stops the clock for scrollRelease,
  // 500 ms, after the last fast sample: until 900 ms.
  const fastScroll = () => scroll([0, 0], [200, 100], [400, 0])

  it('checks once when a fast scroll is released, not when a scroll ends during it', () => {
    const measurer = measuring()
    fastScroll()
    expect(measurer.inspect().stoppedBy).toBe('fast-scroll')
    banner = false
    hit.mockClear()
    runUntil(450)
    window.dispatchEvent(new Event('scrollend'))
    runUntil(899)
    expect(hit).not.toHaveBeenCalled()
    expect(measurer.inspect().covered).toEqual([[100, 140]])
    // The timer set for the release checks.
    runUntil(900)
    expect(hit).toHaveBeenCalled()
    expect(measurer.inspect().covered).toEqual([])
    // The periodic checks count from the release.
    expect(time.fireAt).toBe(3900)
    measurer.stop()
  })

  it('checks at the release of a fast scroll also when something else stops the clock by then', () => {
    const measurer = measuring()
    fastScroll()
    runUntil(450)
    window.dispatchEvent(new Event('scrollend'))
    window.dispatchEvent(new Event('blur'))
    banner = false
    runUntil(900)
    expect(measurer.inspect().stoppedBy).toBe('absent')
    expect(measurer.inspect().covered).toEqual([])
    measurer.stop()
  })

  it('leaves the check at the release of a fast scroll until a hidden page is shown again', () => {
    const measurer = measuring()
    fastScroll()
    runUntil(450)
    window.dispatchEvent(new Event('scrollend'))
    time.visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    // The core does no work while the page is hidden.
    expect(time.fireAt).toBeUndefined()
    banner = false
    hit.mockClear()
    runUntil(60_000)
    expect(hit).not.toHaveBeenCalled()
    // Shown again, the timer runs the check at once.
    time.visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(time.delay).toBe(1)
    runUntil(60_001)
    expect(measurer.inspect().covered).toEqual([])
    measurer.stop()
  })

  it('never checks while the page is hidden', () => {
    time.visibility = 'hidden'
    const measurer = measuring()
    window.dispatchEvent(new Event('scrollend'))
    window.dispatchEvent(new Event('resize'))
    time.now = 60_000
    measurer.getMetrics()
    expect(hit).not.toHaveBeenCalled()
    expect(measurer.inspect().covered).toEqual([])
    // Shown again, the clock runs, and a check is long overdue, so the
    // timer is set to run it at once.
    time.visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(time.delay).toBe(1)
    time.timer?.()
    expect(measurer.inspect().covered).toEqual([[100, 140]])
    measurer.stop()
  })
})

describe('text out of sight', () => {
  // jsdom has no layout. The title is put at 100–140 in the window, and the
  // body at 160–260 but at first 9999 px left of the window, where it is out
  // of sight (ADR-0016). The page cannot scroll.
  let boxes: Record<string, DOMRect>
  let rects: ReturnType<typeof spyOn>
  let focus: ReturnType<typeof spyOn>

  beforeEach(() => {
    boxes = { title: rect(100, 40, 200, 600), body: rect(160, 100, -9999, 600) }
    focus = spyOn(Document.prototype, 'hasFocus').mockReturnValue(true)
    rects = spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return boxes[this.id] ?? rect(0, 0, 0, 0)
    })
    Document.prototype.elementFromPoint = (_x: number, y: number) =>
      document.getElementById(y < 150 ? 'title' : 'body')
  })

  afterEach(() => {
    rects.mockRestore()
    focus.mockRestore()
  })

  it('is decided at each measurement, so text moved into sight counts from the next one', () => {
    const measurer = createMeasurer()
    measurer.start()
    const letters = () => measurer.inspect().text.map((text) => text.letters)
    expect(letters()).toEqual([5, 0])
    // The body slides into the window, which changes no size, and nothing
    // measures it (ADR-0016).
    boxes.body = rect(160, 100, 200, 600)
    expect(letters()).toEqual([5, 0])
    // The next measurement counts it, such as when the window is resized.
    window.dispatchEvent(new Event('resize'))
    expect(letters()).toEqual([5, 8])
    measurer.stop()
  })

  it("measures on a first load's pageshow what the page's own load listeners changed", () => {
    const measurer = createMeasurer()
    measurer.start()
    const letters = () => measurer.inspect().text.map((text) => text.letters)
    // The page's own load listener, added after the core started, runs after
    // the core's and moves the body into the window, which changes no size.
    window.addEventListener(
      'load',
      () => {
        boxes.body = rect(160, 100, 200, 600)
      },
      { once: true },
    )
    window.dispatchEvent(new Event('load'))
    expect(letters()).toEqual([5, 0])
    // On a first load, pageshow comes after every load listener.
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    expect(letters()).toEqual([5, 8])
    measurer.stop()
  })
})

describe('changes in size', () => {
  // jsdom has no layout. As in 'text out of sight': the title is put at
  // 100–140 in the window, and the body at 160–260 but at first 9999 px left
  // of the window, so that a measurement shows by the body's letters. Each
  // measurement reads the document's scroll height once, which counts them.
  // The page cannot scroll.
  const time = mockTime()
  let boxes: Record<string, DOMRect>
  let measured: number
  let stubs: { mockRestore(): void }[]

  beforeEach(() => {
    boxes = { title: rect(100, 40, 200, 600), body: rect(160, 100, -9999, 600) }
    measured = 0
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => {
        measured++
        return 0
      },
    })
    // On the prototype, which the core reads the document through. The
    // test preload puts jsdom's own back after each test.
    Document.prototype.elementFromPoint = (_x: number, y: number) =>
      document.getElementById(y < 150 ? 'title' : 'body')
    stubs = [
      spyOn(Document.prototype, 'hasFocus').mockReturnValue(true),
      spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        return boxes[this.id] ?? rect(0, 0, 0, 0)
      }),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
    delete (document.documentElement as { scrollHeight?: unknown }).scrollHeight
  })

  const { runUntil } = time

  /**
   * A started measurer, measured once at 0 ms, whose size observer has made
   * its report of the sizes it began to watch, in the first frame.
   */
  const measuring = (config: Partial<Config> = {}) => {
    const measurer = createMeasurer({ readingSpeed: 60, ...config })
    measurer.start()
    runUntil(16)
    FakeResizeObserver.latest?.report()
    expect(measured).toBe(1)
    return measurer
  }

  /** The size observer reports a change: the body has grown, and slid into the window. */
  const resized = () => {
    boxes.body = rect(160, 120, 200, 600)
    FakeResizeObserver.latest?.report()
  }

  /** The letters of the title and the body as of the latest measurement. */
  const letters = (measurer: Measurer) => measurer.inspect().text.map((text) => text.letters)

  it('measures nothing for the report the observer makes after it begins to watch, which changes nothing', () => {
    const measurer = measuring()
    runUntil(1000)
    expect(measured).toBe(1)
    measurer.stop()
  })

  it('measures nothing for the report after a rescan, which watches the text again', () => {
    const measurer = measuring()
    runUntil(300)
    measurer.rescan()
    expect(measured).toBe(2)
    runUntil(316)
    FakeResizeObserver.latest?.report()
    runUntil(1000)
    expect(measured).toBe(2)
    measurer.stop()
  })

  it('measures a size that changed between the latest measurement and the observer’s first report', () => {
    const measurer = createMeasurer({ readingSpeed: 60 })
    measurer.start()
    expect(measured).toBe(1)
    // The page's own script grows the body before the first frame, as a
    // load listener may, so the observer's first report carries the change.
    boxes.body = rect(160, 120, 200, 600)
    runUntil(16)
    FakeResizeObserver.latest?.report()
    runUntil(200)
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    measurer.stop()
  })

  it('measures a page that started hidden when it is shown, and nothing for the first report that follows', () => {
    // A hidden page is not rendered, so the observer's first report waits
    // until it is shown, after the measurement that showing it makes.
    time.visibility = 'hidden'
    const measurer = createMeasurer({ readingSpeed: 60 })
    measurer.start()
    runUntil(5000)
    expect(measured).toBe(1)
    time.visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(measured).toBe(2)
    runUntil(5016)
    FakeResizeObserver.latest?.report()
    runUntil(6000)
    expect(measured).toBe(2)
    resized()
    expect(measured).toBe(3)
    measurer.stop()
  })

  it('measures text that had no box at the latest measurement once it gets one', () => {
    // A closed accordion has no box, so the observer leaves it out of the
    // report it makes after it begins to watch. Its first report comes when
    // it opens, and measures.
    boxes.body = rect(0, 0, 0, 0)
    const measurer = measuring()
    runUntil(300)
    expect(measured).toBe(1)
    resized()
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    measurer.stop()
  })

  it('measures a change at once when the latest measurement is 200 ms old or more', () => {
    const measurer = measuring()
    runUntil(200)
    resized()
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    measurer.stop()
  })

  it('measures a change that comes sooner 200 ms after the latest measurement, from the timer', () => {
    const measurer = measuring()
    runUntil(50)
    resized()
    expect(measured).toBe(1)
    expect(letters(measurer)).toEqual([5, 0])
    expect(time.fireAt).toBe(200)
    runUntil(199)
    expect(measured).toBe(1)
    runUntil(200)
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    measurer.stop()
  })

  it('measures a size that changes every frame at most once every 200 ms', () => {
    const measurer = measuring()
    // The body grows a pixel a frame, as an animated height does.
    for (let frame = 1; frame <= 60; frame++) {
      runUntil(frame * 16)
      boxes.body = rect(160, 100 + frame, 200, 600)
      FakeResizeObserver.latest?.report()
    }
    // 60 frames over 960 ms: the waits end at 200, 400, 600 and 800 ms.
    expect(measured).toBe(5)
    runUntil(2000)
    expect(measured).toBe(6)
    measurer.stop()
  })

  it('settles only at the first change in a wait, so a later one does no work', () => {
    // Nothing is reported before 0.1 s of reading time. Then the scroll depth
    // milestone, reached at once on a page that cannot scroll, is emitted.
    const measurer = measuring({
      reportingThreshold: 0.1,
      readingTimeMilestones: [],
      scrollDepthMilestones: [100],
    })
    const reports: number[] = []
    measurer.subscribe(() => reports.push(time.now))
    runUntil(50)
    resized()
    // The timer is late, and a later change in the wait comes first: it
    // settles nothing, and so emits nothing.
    time.now = 150
    FakeResizeObserver.latest?.report()
    expect(reports).toEqual([])
    time.timer?.()
    expect(reports).toEqual([150])
    measurer.stop()
  })

  for (const [what, event] of [
    ['a resize', () => window.dispatchEvent(new Event('resize'))],
    ['a load', () => window.dispatchEvent(new Event('load'))],
    ['a pageshow', () => window.dispatchEvent(new Event('pageshow'))],
  ] as const) {
    it(`measures at once on ${what}, which ends a wait`, () => {
      const measurer = measuring()
      runUntil(50)
      resized()
      runUntil(100)
      event()
      expect(measured).toBe(2)
      expect(letters(measurer)).toEqual([5, 8])
      runUntil(1000)
      expect(measured).toBe(2)
      measurer.stop()
    })
  }

  it('runs a waiting measurement before a check for covered text', () => {
    const measurer = measuring()
    runUntil(50)
    resized()
    runUntil(100)
    // The end of a scroll checks for covered text, which would hit-test the
    // body where it was.
    window.dispatchEvent(new Event('scrollend'))
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    expect(measurer.inspect().covered).toEqual([])
    runUntil(1000)
    expect(measured).toBe(2)
    measurer.stop()
  })

  it('runs a waiting measurement before the periodic check', () => {
    const measurer = measuring()
    // A load measures without checking for covered text.
    runUntil(2900)
    window.dispatchEvent(new Event('load'))
    expect(measured).toBe(2)
    runUntil(2950)
    resized()
    // The check is due at 3000 ms, before the wait ends at 3100.
    runUntil(3000)
    expect(measured).toBe(3)
    runUntil(3500)
    expect(measured).toBe(3)
    measurer.stop()
  })

  it('leaves a waiting measurement to a hidden page until it is shown, which measures', () => {
    const measurer = measuring()
    runUntil(50)
    resized()
    time.visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(time.fireAt).toBeUndefined()
    runUntil(5000)
    expect(measured).toBe(1)
    time.visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(measured).toBe(2)
    expect(letters(measurer)).toEqual([5, 8])
    runUntil(6000)
    expect(measured).toBe(2)
    measurer.stop()
  })
})

describe('text added later', () => {
  // As in 'reports': the text is stacked in the window 100 px apart, in
  // document order, and elementFromPoint answers from the same boxes. The
  // page cannot scroll, so the zone is the whole window. At 60 letters per
  // minute, a letter a second: the title's 5 letters, then the body's 8.
  const config = {
    readingSpeed: 60,
    reportingThreshold: 2,
    readingTimeMilestones: [2],
    readingRatioMilestones: [],
    scrollDepthMilestones: [],
    coverageInterval: 60_000,
  }
  let now = 0
  let stubs: { mockRestore(): void }[]
  let reports: string[]
  let timers: { fire: () => void; delay: number }[]
  let visibility: DocumentVisibilityState
  const texts = () => [...document.querySelectorAll('h1, p')]
  const at = (seconds: number) => {
    now = seconds * 1000
  }
  const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  }

  beforeEach(() => {
    now = 0
    reports = []
    timers = []
    visibility = 'visible'
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    Document.prototype.elementFromPoint = (_x: number, y: number) =>
      texts()[Math.floor(y / 100)] ?? document.body
    stubs = [
      spyOn(Document.prototype, 'hasFocus').mockReturnValue(true),
      spyOn(performance, 'now').mockImplementation(() => now),
      spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const top = Math.max(texts().indexOf(this), 0) * 100
        return rect(top, 100, 0, 500)
      }),
      // The single timer is captured, so that a test fires it by hand.
      spyOn(globalThis, 'setTimeout').mockImplementation(((fire: () => void, delay: number) => {
        timers.push({ fire, delay })
        return 0
      }) as unknown as typeof setTimeout),
    ]
  })

  afterEach(() => {
    for (const stub of stubs) stub.mockRestore()
  })

  /** A started measurer whose reports are logged as in 'reports'. */
  const measuring = (more: Partial<Config> = {}) => {
    const measurer = createMeasurer({ ...config, ...more })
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

  /** Appends a paragraph to the article. */
  const append = (id: string, text: string) => {
    const paragraph = document.createElement('p')
    paragraph.id = id
    paragraph.textContent = text
    document.getElementById('story')?.append(paragraph)
  }

  /** Each text element's id and credited shares, rounded. */
  const credit = (measurer: Measurer) =>
    measurer
      .inspect()
      .text.map((text) => [
        text.node.id,
        text.credited.map((part) => part.map((n) => Math.round(n * 1e6) / 1e6)),
      ])

  describe('rescan', () => {
    it('finds text added since the start, and text still on the page keeps its credit', () => {
      const measurer = measuring()
      at(3)
      append('more', 'More words.')
      measurer.rescan()
      expect(credit(measurer)).toEqual([
        ['title', [[0, 0.6]]],
        ['body', []],
        ['more', []],
      ])
      const { letters, metrics } = measurer.inspect()
      expect(letters).toEqual({ total: 22, credited: 3 })
      expect(metrics.readingTime).toBeCloseTo(3, 9)
      // The new text is read after the body, in document order.
      at(16)
      expect(credit(measurer)).toEqual([
        ['title', [[0, 1]]],
        ['body', [[0, 1]]],
        ['more', [[0, 0.333333]]],
      ])
      measurer.stop()
    })

    it('starts new text uncredited, whatever Object.prototype holds', () => {
      // A prototype pollution bug elsewhere on the page can put plain values
      // on Object.prototype, under the names of a text element's credit.
      const prototype = Object.prototype as Record<string, unknown>
      const pollutions = [{ waiting: 1e9 }, { letters: 1e9, credited: [[0, 1]] }]
      for (const pollution of pollutions) {
        const measurer = measuring()
        try {
          at(3)
          append('more', 'More words.')
          Object.assign(prototype, pollution)
          try {
            measurer.rescan()
          } finally {
            for (const name of Object.keys(pollution)) delete prototype[name]
          }
          expect(credit(measurer)).toEqual([
            ['title', [[0, 0.6]]],
            ['body', []],
            ['more', []],
          ])
          expect(measurer.inspect().letters).toEqual({ total: 22, credited: 3 })
        } finally {
          // Stopped also when an assertion fails, so that its listeners and
          // timer cannot fail the tests after it.
          measurer.stop()
          document.getElementById('more')?.remove()
          now = 0
        }
      }
    })

    it('drops removed text with its letters and credit, and keeps the time and the reports', () => {
      const measurer = measuring()
      at(7.5)
      document.getElementById('title')?.remove()
      measurer.rescan()
      expect(credit(measurer)).toEqual([['body', [[0, 0.3125]]]])
      expect(measurer.inspect().letters).toEqual({ total: 8, credited: 2.5 })
      const { readingTime, readingRatio } = measurer.getMetrics()
      expect(readingTime).toBeCloseTo(7.5, 9)
      expect(readingRatio).toBeCloseTo(0.3125, 9)
      measurer.stop()
      // The milestone is not emitted again, and the summary has every second.
      expect(reports).toEqual(['readingTime 2', 'summary 7'])
    })

    it('measures the text it finds, also while the page is hidden', () => {
      // In a window 150 px high, the title at 0–100 and half the body at
      // 100–200 have been seen: 9 of 13 letters.
      const height = Object.getOwnPropertyDescriptor(window, 'innerHeight') as PropertyDescriptor
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 150 })
      try {
        const measurer = measuring()
        expect(measurer.getMetrics().scrollDepth).toBeCloseTo(9 / 13, 9)
        setVisibility('hidden')
        append('more', 'More words.')
        measurer.rescan()
        // The new text, at 200–300, lies below the lowest point seen.
        expect(measurer.getMetrics().scrollDepth).toBeCloseTo(9 / 22, 9)
        measurer.stop()
      } finally {
        Object.defineProperty(window, 'innerHeight', height)
      }
    })

    it('observes the size of the text it finds', () => {
      const measurer = measuring()
      append('more', 'More words.')
      measurer.rescan()
      expect(FakeResizeObserver.latest?.observed.map((node) => node.id)).toContain('more')
      measurer.stop()
    })

    it('does nothing more once a receiver stops the measurer during it', () => {
      // The text root's watcher, as the size observer's fake: what it
      // observes until it is disconnected.
      const watched: Node[] = []
      const real = globalThis.MutationObserver
      globalThis.MutationObserver = class {
        observe(target: Node) {
          watched.push(target)
        }
        disconnect() {
          watched.length = 0
        }
      } as unknown as typeof MutationObserver
      try {
        const measurer = createMeasurer({ ...config, observe: true })
        // A site's receiver that ends the page view at a milestone.
        measurer.subscribe(() => measurer.stop())
        measurer.start()
        // The milestone of 2 s fell due before the rescan, whose first
        // settle reaches it.
        at(3)
        append('more', 'More words.')
        measurer.rescan()
        expect(measurer.isRunning).toBe(false)
        const names = (nodes: Node[] = []) => nodes.map((node) => node.nodeName)
        expect(names(FakeResizeObserver.latest?.observed)).toEqual([])
        expect(names(watched)).toEqual([])
      } finally {
        globalThis.MutationObserver = real
      }
    })

    it('does nothing without a page view running', () => {
      const measurer = measuring()
      measurer.stop()
      append('more', 'More words.')
      measurer.rescan()
      expect(measurer.isRunning).toBe(false)
      // The stopped measurer keeps no text, and the rescan finds none.
      expect(measurer.inspect().text.map((text) => text.node.id)).toEqual([])
    })
  })

  /** Lets a MutationObserver deliver its records, which come in a microtask. */
  const mutations = () => Promise.resolve()
  const ids = (measurer: Measurer) => measurer.inspect().text.map((text) => text.node.id)

  describe('observe', () => {
    it('finds text added inside the text root 500 ms after the last change', async () => {
      const measurer = measuring({ observe: true })
      append('more', 'More words.')
      await mutations()
      // The single timer waits for the page to stop changing.
      expect(timers.at(-1)?.delay).toBe(500)
      at(0.3)
      append('last', 'Last.')
      await mutations()
      expect(timers.at(-1)?.delay).toBe(500)
      expect(ids(measurer)).toEqual(['title', 'body'])
      at(0.8)
      timers.at(-1)?.fire()
      expect(ids(measurer)).toEqual(['title', 'body', 'more', 'last'])
      measurer.stop()
    })

    it('waits for a hidden page to be shown', async () => {
      const measurer = measuring({ observe: true })
      setVisibility('hidden')
      const count = timers.length
      append('more', 'More words.')
      await mutations()
      at(60)
      // No timer is set, so nothing is done while the page is hidden.
      expect(timers).toHaveLength(count)
      expect(ids(measurer)).toEqual(['title', 'body'])
      setVisibility('visible')
      timers.at(-1)?.fire()
      expect(ids(measurer)).toEqual(['title', 'body', 'more'])
      measurer.stop()
    })

    it('does no work for a change while the page is hidden', async () => {
      const measurer = measuring({ observe: true })
      setVisibility('hidden')
      const clock = performance.now as unknown as Mock<() => number>
      const reads = clock.mock.calls.length
      append('more', 'More words.')
      append('last', 'Last.')
      await mutations()
      // Every settle reads the clock. Each change may read it once, to time
      // the rescan, which waits for the page to be shown.
      expect(clock.mock.calls.length - reads).toBeLessThanOrEqual(1)
      // Before the next covered-text check is due, so that only the rescan is.
      at(30)
      const set = timers.length
      setVisibility('visible')
      // Showing the page sets the timer for the rescan, overdue by now, as
      // soon as a timer can be: in 1 ms.
      expect(timers.length).toBe(set + 1)
      expect(timers.at(-1)?.delay).toBe(1)
      timers.at(-1)?.fire()
      expect(ids(measurer)).toEqual(['title', 'body', 'more', 'last'])
      measurer.stop()
    })

    it('is off by default, and text added is not found', async () => {
      const measurer = measuring()
      append('more', 'More words.')
      await mutations()
      at(60)
      timers.at(-1)?.fire()
      expect(ids(measurer)).toEqual(['title', 'body'])
      measurer.stop()
    })

    it('warns once of an error it did not foresee, and raises nothing in the page', async () => {
      const measurer = measuring({ observe: true })
      const raised: unknown[] = []
      const raise = (event: ErrorEvent) => raised.push(event.error)
      window.addEventListener('error', raise)
      // The change asks the document whether the page shows, outside the
      // settle, which has a guard of its own.
      const broken = new Error('broken')
      Object.defineProperty(Document.prototype, 'visibilityState', {
        configurable: true,
        get: () => {
          throw broken
        },
      })
      append('more', 'More words.')
      await mutations()
      append('last', 'Last.')
      await mutations()
      window.removeEventListener('error', raise)
      expect(raised).toEqual([])
      expect(warn.mock.calls).toEqual([['Kntnt Engagement Metrics: unexpected error:', broken]])
      expect(takeCaught()).toBe(true)
      measurer.stop()
      takeCaught()
    })

    it('stops with the page view', () => {
      const measurer = measuring({ observe: true })
      const disconnect = spyOn(MutationObserver.prototype, 'disconnect')
      measurer.stop()
      expect(disconnect).toHaveBeenCalled()
      disconnect.mockRestore()
    })
  })

  describe('configure', () => {
    it('finds the text again when a selector changes, and the text keeps its credit', () => {
      const measurer = measuring()
      at(7.5)
      measurer.configure({ exclude: '#title' })
      expect(credit(measurer)).toEqual([['body', [[0, 0.3125]]]])
      // The title is no longer text, so it comes back as new text.
      measurer.configure({ text: 'h1', exclude: '' })
      expect(credit(measurer)).toEqual([['title', []]])
      measurer.stop()
    })

    it('starts watching for added text when observe is turned on', async () => {
      const measurer = measuring()
      measurer.configure({ observe: true })
      append('more', 'More words.')
      await mutations()
      at(0.5)
      timers.at(-1)?.fire()
      expect(ids(measurer)).toEqual(['title', 'body', 'more'])
      measurer.stop()
    })
  })

  describe('reset', () => {
    it('ends the page view with its summary, and starts a new one with every milestone re-armed', () => {
      const measurer = measuring()
      at(3.5)
      // A single-page app shows another view.
      const story = document.getElementById('story') as Element
      story.innerHTML = '<h1 id="next">Next</h1><p id="lead">Other words.</p>'
      measurer.reset()
      expect(reports).toEqual(['readingTime 2', 'summary 3'])
      expect(measurer.isRunning).toBe(true)
      expect(credit(measurer)).toEqual([
        ['next', []],
        ['lead', []],
      ])
      expect(measurer.getMetrics().readingTime).toBe(0)
      at(6)
      measurer.stop()
      expect(reports).toEqual(['readingTime 2', 'summary 3', 'readingTime 2', 'summary 2'])
    })
  })

  describe('stop', () => {
    it('lets go of the text, and keeps the final figures', () => {
      const measurer = measuring()
      at(7.5)
      measurer.stop()
      const { text, letters, metrics } = measurer.inspect()
      expect(text.length).toBe(0)
      expect(letters).toEqual({ total: 13, credited: 7.5 })
      expect(metrics.readingTime).toBeCloseTo(7.5, 9)
      expect(metrics.readingRatio).toBeCloseTo(7.5 / 13, 9)
      expect(measurer.getMetrics()).toEqual(metrics)
    })

    it('shows the text to a receiver of its summary', () => {
      const measurer = measuring()
      let shown: string[] = []
      measurer.subscribe((report) => {
        if (report.type === 'summary') shown = ids(measurer)
      })
      at(7.5)
      measurer.stop()
      expect(shown).toEqual(['title', 'body'])
    })

    for (const call of ['reset', 'start'] as const) {
      it(`ends stopped, keeping and observing nothing, when a receiver of its summary calls ${call}()`, () => {
        const measurer = measuring()
        measurer.subscribe((report) => {
          if (report.type === 'summary') measurer[call]()
        })
        at(7.5)
        expect(() => measurer.stop()).not.toThrow()
        expect(measurer.isRunning).toBe(false)
        expect(ids(measurer)).toEqual([])
        expect(FakeResizeObserver.latest?.observed.length).toBe(0)
        expect(options().every((option) => option?.signal?.aborted)).toBe(true)
      })
    }

    it('lets a new page view start, which measures as before', () => {
      const measurer = measuring()
      at(3)
      measurer.stop()
      measurer.start()
      at(5)
      expect(credit(measurer)).toEqual([
        ['title', [[0, 0.4]]],
        ['body', []],
      ])
      measurer.stop()
    })
  })

  describe('inspect', () => {
    it('leaves out text removed from the page, which keeps its credit until a rescan', () => {
      const measurer = measuring()
      at(3)
      const title = document.getElementById('title') as Element
      title.remove()
      expect(ids(measurer)).toEqual(['body'])
      // Attached again, as a tab panel may be, it has its credit.
      document.getElementById('story')?.prepend(title)
      expect(credit(measurer)).toEqual([
        ['title', [[0, 0.6]]],
        ['body', []],
      ])
      measurer.stop()
    })

    it('asks the document whether text is on the page through the prototype', () => {
      const measurer = measuring()
      // jsdom does not let a form named contains shadow the document's
      // method, as a browser does, so an own property stands in for it.
      Object.defineProperty(document, 'contains', { configurable: true, value: () => true })
      try {
        const title = document.getElementById('title') as Element
        title.remove()
        expect(ids(measurer)).toEqual(['body'])
      } finally {
        delete (document as { contains?: unknown }).contains
      }
      measurer.stop()
    })

    it('leaves out text moved into another document or into a shadow root', () => {
      const measurer = measuring()
      const title = document.getElementById('title') as Element
      const body = document.getElementById('body') as Element
      // An app may move text it takes off the page into a document of its
      // own, where it stays connected, and with it that document.
      const staging = document.implementation.createHTMLDocument('')
      staging.body.append(title)
      expect(title.isConnected).toBe(true)
      expect(ids(measurer)).toEqual(['body'])
      // Text moved into a shadow root is not in the page's document tree.
      const host = document.createElement('div')
      document.getElementById('story')?.append(host)
      host.attachShadow({ mode: 'closed' }).append(body)
      expect(body.isConnected).toBe(true)
      expect(ids(measurer)).toEqual([])
      measurer.stop()
    })
  })
})
