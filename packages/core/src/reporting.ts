import { callDocument } from './dom.js'
import type { Config, Metrics, MilestoneReport, Report, SummaryReport } from './types.js'
import { warn } from './warn.js'

/** Receives the core's reports, as registered with `subscribe()`. */
export type Receiver = (report: Report) => void

/** Sends reports to the receivers and then as DOM events (ADR-0007). */
export interface Emitter {
  /** Registers a receiver. Returns a function that unregisters it. */
  subscribe(receiver: Receiver): () => void
  /** Sends a report to every receiver, then dispatches it on `document`. */
  emit(report: Report): void
  /**
   * Dispatches `kntnt-engagement-metrics:end` on `document` at once. The
   * reports being delivered first reach the receivers they have yet to
   * reach, and `document`, or, if their DOM event is under way, no more
   * listeners.
   */
  end(): void
}

/** A report being delivered, as far as it has come. */
interface Delivery {
  readonly report: Report
  /**
   * The receivers it has yet to reach, of those registered when it was
   * emitted. One unregistered since is skipped.
   */
  readonly rest: ArrayIterator<Receiver>
  /** Its DOM event, once it is dispatched. */
  event?: CustomEvent<Report>
}

/**
 * Creates the emitter of a measurer. Each receiver is called in its own
 * `try`/`catch`, so that a broken add-on affects neither the others, nor the
 * DOM event, nor the measurement. It warns once, not on every report.
 *
 * @returns The emitter, with no receivers yet.
 */
export function createEmitter(): Emitter {
  const receivers = new Set<Receiver>()
  const failed = new WeakSet<Receiver>()
  // The reports being delivered, the latest last. There is more than one
  // when a receiver or a listener causes another report.
  const deliveries: Delivery[] = []
  /**
   * Sends a report to the receivers it has yet to reach, then dispatches it
   * on `document`, once. The receivers come from the delivery's own
   * iterator, so that end() can finish a delivery that a receiver of it
   * interrupted, and the interrupted delivery then finds nothing left. A
   * receiver unregistered during the report is skipped.
   */
  const deliver = (delivery: Delivery) => {
    for (const receiver of delivery.rest) {
      if (!receivers.has(receiver)) continue
      try {
        receiver(delivery.report)
      } catch (error) {
        if (failed.has(receiver)) continue
        failed.add(receiver)
        // Logged as it is: a receiver can throw anything, and quoting
        // something that is not a string, such as a Symbol, would throw
        // here and skip the other receivers and the DOM event.
        warn('a receiver of reports failed:', error)
      }
    }
    if (delivery.event) return
    // After the receivers, as docs/api-contracts.md promises. It neither
    // bubbles nor can be cancelled: it tells, and asks nothing back. Its
    // options have no prototype, because the browser reads bubbles and
    // cancelable, left out, from Object.prototype, where a script could
    // have set them. Dispatched through the prototype (see dom.ts), for a
    // name in the page can take the place of the document's dispatchEvent.
    delivery.event = new CustomEvent(`kntnt-engagement-metrics:${delivery.report.type}`, {
      __proto__: null,
      detail: delivery.report,
    } as CustomEventInit<Report>)
    callDocument('dispatchEvent', delivery.event)
  }
  return {
    subscribe(receiver) {
      // A receiver that is not a function, as when a site's script passes an
      // option it left out, is ignored. It could never take a report, and
      // the catch below could not record its failure: a WeakSet holds only
      // objects, so the add would throw there, and every report would miss
      // the receivers after it and the DOM event, and stop() its clean-up.
      // Only functions get past this, so the catch cannot throw.
      if (typeof receiver !== 'function') {
        warn('a receiver of reports must be a function; ignored')
        return () => {}
      }
      receivers.add(receiver)
      return () => {
        receivers.delete(receiver)
      }
    },
    emit(report) {
      // The receivers registered when the report is emitted, each once. A
      // receiver that subscribes during the report, or unsubscribes and
      // subscribes again, would otherwise be reached again by a loop over
      // the set: one that renews itself on every report would get the same
      // report without end, and hold the page.
      const delivery: Delivery = { report, rest: [...receivers].values() }
      deliveries.push(delivery)
      try {
        deliver(delivery)
      } finally {
        // Also if a page has made dispatchEvent throw, so that a later end
        // does not deliver the report again.
        deliveries.pop()
      }
    },
    end() {
      // A receiver or a listener that stops the page view while a report is
      // delivered ends it during the delivery. The end must reach the
      // add-ons before that call returns: a single-page app may then show
      // its next view and make an add-on's tool ready, which would get what
      // the add-on holds of the ended one. Yet no report of the page view
      // may reach an add-on after its end, which would hold it into the next
      // one. So each report being delivered, the latest first, first reaches
      // the receivers it has yet to reach, and document. A report whose DOM
      // event is being dispatched cannot reach the listeners after the one
      // that ended the page view before that listener returns, so they do
      // not get it: an add-on among them sends less, never more.
      for (const delivery of [...deliveries].reverse()) {
        delivery.event?.stopImmediatePropagation()
        deliver(delivery)
      }
      // Without options, the browser reads neither bubbles nor cancelable,
      // so it neither bubbles nor can be cancelled. Dispatched through the
      // prototype, as the reports are.
      callDocument('dispatchEvent', new Event('kntnt-engagement-metrics:end'))
    },
  }
}

type Metric = MilestoneReport['metric']

/** The order in which milestones reached at the same settle are emitted. */
const order: readonly Metric[] = ['readingTime', 'readingRatio', 'scrollDepth']

/** A metric in the unit of its milestones: seconds, or percent for the shares. */
const scaled = (metrics: Metrics, metric: Metric) =>
  metric === 'readingTime' ? metrics.readingTime : metrics[metric] * 100

/** How an emitted milestone is kept in `Reporting.emitted`. */
const key = (metric: Metric, value: number) => `${metric} ${value}`

/** What one page view has reported so far. A new page view starts a new one. */
export interface Reporting {
  /** The milestones emitted, each as `metric value`. */
  readonly emitted: Set<string>
  /** Whole seconds of reading time sent in summaries. */
  reportedSeconds: number
}

/**
 * The reporting state of a page view that has reported nothing.
 *
 * @returns A state with no milestone emitted and no second reported.
 */
export const createReporting = (): Reporting => ({ emitted: new Set(), reportedSeconds: 0 })

/**
 * The milestones reached since the previous call, in the order they are
 * emitted, and marks them as emitted.
 *
 * @param reporting - The page view's reporting state, updated in place.
 * @param metrics - The metrics as of the latest settle, frozen.
 * @param config - The current settings, with the threshold and milestones.
 * @returns The milestone reports to emit, frozen, in order.
 */
export function milestones(
  reporting: Reporting,
  metrics: Metrics,
  config: Config,
): MilestoneReport[] {
  const reports: MilestoneReport[] = []
  // Nothing is reported before the threshold (ADR-0008), so that a bounce in
  // Matomo again means the visitor did not read. When it is reached, every
  // milestone reached so far is emitted at once.
  if (metrics.readingTime < config.reportingThreshold) return reports
  for (const metric of order) {
    // The lists are sorted, so the first milestone not reached ends the list.
    for (const value of config[`${metric}Milestones`]) {
      if (scaled(metrics, metric) < value) break
      // Kept by value rather than by place in the list, so that configure()
      // can change a list without a milestone being emitted twice.
      const emitted = key(metric, value)
      if (reporting.emitted.has(emitted)) continue
      reporting.emitted.add(emitted)
      reports.push(Object.freeze({ type: 'milestone', metric, value, metrics }))
    }
  }
  return reports
}

/**
 * The clock time until the next reading time or reading ratio milestone not
 * yet emitted in this page view, or until the reporting threshold, which
 * emits the milestones already reached.
 * These are reached only while the clock runs, so the timer is set for them
 * (ADR-0006). Scroll depth milestones are reached by scrolling and by changes
 * in size, which settle anyway.
 *
 * @param reporting - The page view's reporting state, whose milestones
 *   already emitted are not waited for.
 * @param metrics - The metrics as of the latest settle.
 * @param letters - The rendered letters of the text, the reading ratio's
 *   denominator. Text that opens or closes changes it, and the next settle
 *   asks again.
 * @param config - The current settings, with the reading speed and milestones.
 * @returns Milliseconds of running clock, or Infinity if none is left.
 */
export function nextMilestone(
  reporting: Reporting,
  metrics: Metrics,
  letters: number,
  config: Config,
): number {
  const { readingTime, readingRatio } = metrics
  const { readingSpeed, reportingThreshold } = config
  // The list is sorted, so the first milestone above the reading time is the
  // next. It is not spread into Math.min(): a data- attribute can hold more
  // milestones than a function call takes as arguments, and the call would
  // throw a RangeError on every settle.
  const time = Math.min(
    reportingThreshold > readingTime ? reportingThreshold : Infinity,
    config.readingTimeMilestones.find((v) => v > readingTime) ?? Infinity,
  )
  // The reading ratio falls when text opens (ADR-0016), and can fall below
  // milestones already emitted. They are not emitted again, so the timer is
  // not set for them. Reading time never falls, so no milestone above it has
  // been emitted.
  const ratio = config.readingRatioMilestones.find(
    (v) => readingRatio * 100 < v && !reporting.emitted.has(key('readingRatio', v)),
  )
  // The clock credits letters at the reading speed while it runs.
  const toRatio = ratio ? (((ratio / 100 - readingRatio) * letters) / readingSpeed) * 60 : Infinity
  return Math.min(time - readingTime, toRatio) * 1000
}

/**
 * The summary of the reading time not yet reported, if a whole second is due,
 * and marks it as reported. Only unreported seconds are sent, so the
 * summaries of a page view never count the same time twice, and whole seconds
 * keep the add-ons' totals exact without fractions (ADR-0009).
 *
 * @param reporting - The page view's reporting state, updated in place.
 * @param metrics - The metrics as of the latest settle, frozen.
 * @param config - The current settings, with the reporting threshold.
 * @returns The summary to emit, frozen, or undefined if none is due.
 */
export function summary(
  reporting: Reporting,
  metrics: Metrics,
  config: Config,
): SummaryReport | undefined {
  if (metrics.readingTime < config.reportingThreshold) return
  const addedReadingTime = Math.floor(metrics.readingTime) - reporting.reportedSeconds
  if (addedReadingTime < 1) return
  reporting.reportedSeconds += addedReadingTime
  return Object.freeze({ type: 'summary', addedReadingTime, metrics })
}
