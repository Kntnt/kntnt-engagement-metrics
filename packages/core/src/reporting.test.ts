import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { resolveConfig } from './config.js'
import { createEmitter, createReporting, milestones, nextMilestone, summary } from './reporting.js'
import type { Config, Metrics, Report } from './types.js'

const config = (input: Partial<Config> = {}) => resolveConfig(input)

const at = (readingTime: number, readingRatio = 0, scrollDepth = 0): Metrics => ({
  readingTime,
  readingRatio,
  scrollDepth,
})

/** The reports as `metric value`, which is easier to read in a failure. */
const names = (reports: { metric: string; value: number }[]) =>
  reports.map(({ metric, value }) => `${metric} ${value}`)

describe('milestones', () => {
  it('reports nothing before the reporting threshold, whatever is reached', () => {
    const reporting = createReporting()
    expect(milestones(reporting, at(9.99, 0.9, 1), config())).toEqual([])
  })

  it('at the threshold, emits every milestone already reached: time, ratio, depth, ascending', () => {
    const reporting = createReporting()
    expect(names(milestones(reporting, at(10, 0.5, 0.8), config()))).toEqual([
      'readingTime 10',
      'readingRatio 25',
      'readingRatio 50',
      'scrollDepth 25',
      'scrollDepth 50',
      'scrollDepth 75',
    ])
  })

  it('compares shares in percent, a milestone being reached when the metric is at it', () => {
    const reporting = createReporting()
    const reports = milestones(reporting, at(30, 0.25, 0.2499), config())
    expect(names(reports)).toEqual(['readingTime 10', 'readingTime 30', 'readingRatio 25'])
  })

  it('emits frozen reports that carry the metrics', () => {
    const metrics = Object.freeze(at(10))
    const [report] = milestones(createReporting(), metrics, config())
    expect(report).toEqual({ type: 'milestone', metric: 'readingTime', value: 10, metrics })
    expect(Object.isFrozen(report)).toBe(true)
  })

  it('uses the configured lists and threshold', () => {
    const reporting = createReporting()
    const custom = config({
      reportingThreshold: 5,
      readingTimeMilestones: [5, 20],
      readingRatioMilestones: [10],
      scrollDepthMilestones: [40, 20],
    })
    expect(names(milestones(reporting, at(5, 0.1, 0.3), custom))).toEqual([
      'readingTime 5',
      'readingRatio 10',
      'scrollDepth 20',
    ])
  })

  it('emits each milestone once per page view, as it is reached', () => {
    const reporting = createReporting()
    expect(names(milestones(reporting, at(12, 0.1, 0.3), config()))).toEqual([
      'readingTime 10',
      'scrollDepth 25',
    ])
    expect(milestones(reporting, at(20, 0.2, 0.3), config())).toEqual([])
    expect(names(milestones(reporting, at(31, 0.3, 0.3), config()))).toEqual([
      'readingTime 30',
      'readingRatio 25',
    ])
    expect(milestones(reporting, at(31, 0.3, 0.3), config())).toEqual([])
  })

  it('emits a milestone added by configure() once, and none twice', () => {
    const reporting = createReporting()
    milestones(reporting, at(31), config())
    const changed = config({ readingTimeMilestones: [20, 30, 40] })
    expect(names(milestones(reporting, at(31), changed))).toEqual(['readingTime 20'])
    expect(milestones(reporting, at(31), changed)).toEqual([])
  })

  it('re-arms every milestone in a new page view', () => {
    // ADR-0009: a page read to the end sends at most 13 milestones.
    milestones(createReporting(), at(300, 1, 1), config())
    expect(milestones(createReporting(), at(300, 1, 1), config())).toHaveLength(13)
  })
})

describe('summary', () => {
  it('is not due before the reporting threshold', () => {
    expect(summary(createReporting(), at(9.9), config())).toBeUndefined()
  })

  it('carries the whole seconds of reading time, frozen, with the metrics', () => {
    const metrics = Object.freeze(at(12.7, 0.1, 0.3))
    const report = summary(createReporting(), metrics, config())
    expect(report).toEqual({ type: 'summary', addedReadingTime: 12, metrics })
    expect(Object.isFrozen(report)).toBe(true)
  })

  it('is due only once a whole second has been added since the previous one', () => {
    const reporting = createReporting()
    summary(reporting, at(12.7), config())
    expect(summary(reporting, at(12.99), config())).toBeUndefined()
    expect(summary(reporting, at(13.01), config())?.addedReadingTime).toBe(1)
    expect(summary(reporting, at(13.5), config())).toBeUndefined()
  })

  it('adds up to the whole seconds of reading time over any number of hides', () => {
    const reporting = createReporting()
    const hides = [10.2, 10.9, 11.4, 15, 15.99, 47.3, 47.5, 120.01]
    let sum = 0
    for (const readingTime of hides) {
      sum += summary(reporting, at(readingTime), config())?.addedReadingTime ?? 0
    }
    expect(sum).toBe(120)
  })

  it('starts from nothing in a new page view', () => {
    summary(createReporting(), at(30), config())
    expect(summary(createReporting(), at(30), config())?.addedReadingTime).toBe(30)
  })
})

describe('nextMilestone', () => {
  // 600 letters per minute is 10 letters per second.
  const slow = config({ readingSpeed: 600 })

  it('is the reporting threshold while it has not been reached', () => {
    expect(nextMilestone(createReporting(), at(4), 1000, slow)).toBe(6000)
  })

  it('is the next reading time milestone', () => {
    // So much text that 25 % of it takes longer than either.
    expect(nextMilestone(createReporting(), at(12), 100_000, slow)).toBe(18_000)
    expect(nextMilestone(createReporting(), at(30), 100_000, slow)).toBe(30_000)
  })

  it('is the next reading ratio milestone, at the reading speed', () => {
    // 50 more letters reach 25 % of 1000.
    expect(nextMilestone(createReporting(), at(12, 0.2), 1000, slow)).toBeCloseTo(5000, 6)
    // 25 % is reached, and 50 % of 10,000 is 2,500 letters away.
    expect(nextMilestone(createReporting(), at(12, 0.25), 10_000, slow)).toBe(18_000)
    expect(nextMilestone(createReporting(), at(29.5, 0.25), 10_000, slow)).toBe(500)
  })

  it('is the first reading ratio milestone not yet emitted, after the ratio falls', () => {
    // 25 % and 50 % were emitted at 60 %, then text opened and the ratio fell
    // to 20 %. 75 % of 1000 letters is 550 letters away.
    const reporting = createReporting()
    milestones(reporting, at(300, 0.6), slow)
    expect(nextMilestone(reporting, at(300, 0.2), 1000, slow)).toBeCloseTo(55_000, 6)
  })

  it('never comes when every milestone has been reached', () => {
    expect(nextMilestone(createReporting(), at(300, 0.95, 0.5), 1000, slow)).toBe(
      Number.POSITIVE_INFINITY,
    )
  })

  it('is found in a list of reading time milestones of any length', () => {
    // A data- attribute can hold millions of milestones, more than a
    // function call takes as arguments.
    const many = { ...slow, readingTimeMilestones: Array.from({ length: 3e6 }, (_, i) => i + 1) }
    expect(nextMilestone(createReporting(), at(12.5), 100_000, many)).toBe(500)
    expect(nextMilestone(createReporting(), at(4), 100_000, many)).toBe(1000)
  })
})

describe('createEmitter', () => {
  const milestone = Object.freeze({
    type: 'milestone',
    metric: 'readingTime',
    value: 10,
    metrics: Object.freeze(at(10)),
  } as const)
  const summarised = Object.freeze({
    type: 'summary',
    addedReadingTime: 12,
    metrics: Object.freeze(at(12)),
  } as const)

  let warn: ReturnType<typeof spyOn>
  let events: Event[]
  const listener = (event: Event) => events.push(event)
  const types = ['kntnt-engagement-metrics:milestone', 'kntnt-engagement-metrics:summary']

  beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
    events = []
    for (const type of types) document.addEventListener(type, listener)
  })

  afterEach(() => {
    warn.mockRestore()
    for (const type of types) document.removeEventListener(type, listener)
  })

  it('calls each receiver with each report until it unsubscribes', () => {
    const emitter = createEmitter()
    const first: Report[] = []
    const second: Report[] = []
    const unsubscribe = emitter.subscribe((report) => first.push(report))
    emitter.subscribe((report) => second.push(report))
    emitter.emit(milestone)
    unsubscribe()
    emitter.emit(summarised)
    expect(first).toEqual([milestone])
    expect(second).toEqual([milestone, summarised])
  })

  it('sends each report once to each receiver registered when it is emitted', () => {
    const emitter = createEmitter()
    const log: string[] = []
    // A receiver that renews its subscription on every report, as an
    // integration that refreshes its registration might. It stops after 10
    // calls, so that a test of an emitter that calls it again for the same
    // report ends.
    let unsubscribe = () => {}
    const renewing = (report: Report) => {
      log.push(`renewing ${report.type}`)
      if (log.length > 10) return
      unsubscribe()
      unsubscribe = emitter.subscribe(renewing)
    }
    unsubscribe = emitter.subscribe(renewing)
    // One that subscribes another during a report, which gets the next one.
    emitter.subscribe((report) => {
      log.push(`adding ${report.type}`)
      emitter.subscribe((later) => log.push(`added in ${report.type} gets ${later.type}`))
    })
    emitter.emit(milestone)
    emitter.emit(summarised)
    // Renewed, a receiver comes after those registered before it renewed.
    expect(log).toEqual([
      'renewing milestone',
      'adding milestone',
      'adding summary',
      'renewing summary',
      'added in milestone gets summary',
    ])
    expect(events.map((event) => event.type)).toEqual(types)
  })

  it('skips a receiver that another unsubscribes during a report', () => {
    const emitter = createEmitter()
    const log: string[] = []
    let unsubscribeLast = () => {}
    emitter.subscribe((report) => {
      log.push(`first ${report.type}`)
      unsubscribeLast()
    })
    unsubscribeLast = emitter.subscribe((report) => log.push(`last ${report.type}`))
    emitter.emit(milestone)
    expect(log).toEqual(['first milestone'])
  })

  it('dispatches each report on document, after the receivers', () => {
    const emitter = createEmitter()
    const log: string[] = []
    emitter.subscribe((report) => log.push(`receiver ${report.type}`))
    for (const type of types) {
      document.addEventListener(type, (event) => log.push(event.type), { once: true })
    }
    emitter.emit(milestone)
    emitter.emit(summarised)
    expect(log).toEqual([
      'receiver milestone',
      'kntnt-engagement-metrics:milestone',
      'receiver summary',
      'kntnt-engagement-metrics:summary',
    ])
    const [event] = events as CustomEvent<Report>[]
    expect(event?.detail).toBe(milestone)
    expect(event?.bubbles).toBe(false)
    expect(event?.cancelable).toBe(false)
  })

  it('dispatches reports and the end of a page view on document through the prototype', () => {
    // jsdom does not let a form named dispatchEvent shadow the document's
    // method, as a browser does, so an own property stands in for it.
    const ends: string[] = []
    const heard = (event: Event) => ends.push(event.type)
    document.addEventListener('kntnt-engagement-metrics:end', heard)
    Object.defineProperty(document, 'dispatchEvent', {
      configurable: true,
      value: () => {
        throw new Error('a form in the place of dispatchEvent')
      },
    })
    try {
      const emitter = createEmitter()
      emitter.emit(milestone)
      emitter.end()
    } finally {
      delete (document as { dispatchEvent?: unknown }).dispatchEvent
      document.removeEventListener('kntnt-engagement-metrics:end', heard)
    }
    expect(events.map((event) => event.type)).toEqual(types.slice(0, 1))
    expect(ends).toEqual(['kntnt-engagement-metrics:end'])
  })

  it('isolates a receiver that throws, and warns once for it', () => {
    const emitter = createEmitter()
    const received: Report[] = []
    emitter.subscribe(() => {
      throw new Error('broken add-on')
    })
    emitter.subscribe((report) => received.push(report))
    expect(() => {
      emitter.emit(milestone)
      emitter.emit(summarised)
    }).not.toThrow()
    expect(received).toEqual([milestone, summarised])
    expect(events.map((event) => event.type)).toEqual(types)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('ignores a receiver that is not a function, with one warning', () => {
    // A site's script may pass an option it left out, as in
    // subscribe(options.onReport). Neither a value that cannot be called,
    // nor one that cannot be kept in a WeakSet, such as a registered
    // Symbol, may cost the other receivers or the DOM event a report.
    const notFunctions = [undefined, null, 42, 'receiver', Symbol.for('receiver'), {}]
    for (const value of notFunctions) {
      warn.mockClear()
      events = []
      const emitter = createEmitter()
      const received: Report[] = []
      const unsubscribe = emitter.subscribe(value as unknown as (report: Report) => void)
      emitter.subscribe((report) => received.push(report))
      expect(warn).toHaveBeenCalledTimes(1)
      expect(() => {
        emitter.emit(milestone)
        emitter.emit(summarised)
        unsubscribe()
      }).not.toThrow()
      expect(received).toEqual([milestone, summarised])
      expect(events.map((event) => event.type)).toEqual(types)
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })

  it('isolates a receiver that is a function but cannot be called as one', () => {
    // A class, and a proxy of a function that has been revoked, are
    // functions, but calling either throws.
    const { proxy, revoke } = Proxy.revocable(() => {}, {})
    revoke()
    for (const receiver of [class Receiver {}, proxy]) {
      warn.mockClear()
      events = []
      const emitter = createEmitter()
      const received: Report[] = []
      emitter.subscribe(receiver as unknown as (report: Report) => void)
      emitter.subscribe((report) => received.push(report))
      expect(() => {
        emitter.emit(milestone)
        emitter.emit(summarised)
      }).not.toThrow()
      expect(received).toEqual([milestone, summarised])
      expect(events.map((event) => event.type)).toEqual(types)
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })

  it('isolates a receiver that throws something that cannot be turned into a string', () => {
    const unquotable = [
      Symbol('broken'),
      Object.create(null),
      {
        toString() {
          throw new Error('cannot say')
        },
      },
    ]
    for (const thrown of unquotable) {
      warn.mockClear()
      events = []
      const emitter = createEmitter()
      const received: Report[] = []
      emitter.subscribe(() => {
        throw thrown
      })
      emitter.subscribe((report) => received.push(report))
      expect(() => {
        emitter.emit(milestone)
        emitter.emit(summarised)
      }).not.toThrow()
      expect(received).toEqual([milestone, summarised])
      expect(events.map((event) => event.type)).toEqual(types)
      expect(warn).toHaveBeenCalledTimes(1)
      // Logged as it is, for the console to show.
      expect(warn.mock.calls[0]).toContain(thrown)
    }
  })
})
