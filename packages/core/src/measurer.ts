import { createClock, metrics, nextEvent, settle } from './clock.js'
import { resolveConfig } from './config.js'
import { measure, type View } from './geometry.js'
import { createEmitter, createReporting, milestones, nextMilestone, summary } from './reporting.js'
import { findText, type Text } from './text.js'
import type { Config, Inspection, Measurer, Metrics } from './types.js'

/**
 * Creates a measurer with `config` merged over the defaults. It does not
 * start measuring until `start()` is called.
 *
 * @example
 * const measurer = createMeasurer({ readingSpeed: 1000 })
 * measurer.start()
 */
export function createMeasurer(config?: Partial<Config>): Measurer {
  let settings = resolveConfig(config)
  let clock = createClock<Text>([], performance.now())
  // What the current page view has reported, and to whom.
  let reporting = createReporting()
  const emitter = createEmitter()
  // Set while a page view runs. Every listener is tied to its signal.
  let controller: AbortController | undefined
  let observer: ResizeObserver | undefined
  // The single timer (ADR-0006), and the time it is due.
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Number.POSITIVE_INFINITY
  let view: View = { scrollY: 0, windowHeight: 0, maxScroll: 0 }

  /**
   * Settles the clock to now, sets the timer for its next event and emits the
   * milestones now reached. Every event handler calls it, so there is no loop.
   *
   * @param remeasure - Measure the geometry first, unless the page is hidden.
   */
  const update = (remeasure?: boolean) => {
    if (!controller) return
    const visible = document.visibilityState === 'visible'
    // No layout is read while the page is hidden. Showing it again calls
    // this with remeasure, which catches up on any change in between.
    if (remeasure && visible) view = measure(clock.texts)
    const now = performance.now()
    const { readingSpeed, readingZone } = settings
    settle(clock, { ...view, now, visible, readingSpeed, readingZone })
    const current = Object.freeze(metrics(clock))
    const reached = milestones(reporting, current, settings)
    const milestone = nextMilestone(current, clock.letters, settings)
    schedule(now, now + nextEvent(clock, readingSpeed, milestone))
    // Last, so that a receiver that calls back into the measurer, even to
    // stop it, finds its state complete.
    for (const report of reached) emitter.emit(report)
  }

  /**
   * Settles and emits a summary of the reading time not yet reported, if a
   * whole second is due. Runs whenever the visitor may not come back: the
   * page is hidden or left, or the page view ends (ADR-0009).
   */
  const summarise = () => {
    if (!controller) return
    update()
    const report = summary(reporting, Object.freeze(metrics(clock)), settings)
    if (report) emitter.emit(report)
  }

  const schedule = (now: number, next: number) => {
    // The next event stays put as the clock runs, so getMetrics() and
    // inspect(), which settle, keep the timer unless the state changed.
    if (Math.round(next) === Math.round(due)) return
    clearTimeout(timer)
    due = next
    if (next === Number.POSITIVE_INFINITY) return
    // Rounded up, so that the text has run out when the timer fires. At
    // least 1 ms, because rounding can leave a milestone a hair away, too
    // close for performance.now() to tell apart: a timer due at once would
    // credit nothing, and under a fake clock it would fire again forever.
    timer = setTimeout(fire, Math.max(1, Math.ceil(next - now)))
  }

  const fire = () => {
    due = Number.POSITIVE_INFINITY
    update()
  }

  const start = () => {
    if (controller) return
    const { root, texts } = findText(settings)
    clock = createClock(texts, performance.now())
    // A new page view re-arms the threshold and every milestone.
    reporting = createReporting()
    // Without text, nothing is registered and nothing is reported.
    if (!texts.length) return
    controller = new AbortController()
    const listen = (target: EventTarget, types: string[], handler: () => void) => {
      for (const type of types) {
        target.addEventListener(type, handler, { passive: true, signal: controller?.signal })
      }
    }
    listen(window, ['scroll'], () => {
      view.scrollY = window.scrollY
      update()
    })
    // Anything that can move the text re-measures it. A page restored from
    // the back/forward cache continues its page view, with the milestones
    // already emitted kept, and the hidden time is never credited.
    listen(window, ['resize', 'load', 'pageshow'], () => update(true))
    listen(document, ['visibilitychange'], () =>
      document.visibilityState === 'hidden' ? summarise() : update(true),
    )
    // Covers a page that is closed without being hidden first. One that is
    // hidden as well sends nothing twice, because only unreported seconds go.
    listen(window, ['pagehide'], summarise)
    observer = new ResizeObserver(() => update(true))
    for (const node of [document.documentElement, root, ...texts.map((text) => text.node)]) {
      observer.observe(node)
    }
    document.fonts?.ready.then(() => update(true))
    view = measure(texts)
    update()
  }

  const stop = () => {
    summarise()
    controller?.abort()
    observer?.disconnect()
    clearTimeout(timer)
    controller = undefined
    due = Number.POSITIVE_INFINITY
  }

  const configure = (input: Partial<Config>) => {
    // Credit the time so far at the old settings, then apply the new ones.
    update()
    settings = resolveConfig(input, settings)
    update()
  }

  const getMetrics = (): Metrics => {
    update()
    return Object.freeze(metrics(clock))
  }

  const inspect = (): Inspection => {
    update()
    const freeze = Object.freeze
    return freeze({
      metrics: freeze(metrics(clock)),
      clock: controller && !clock.stoppedBy ? 'running' : 'stopped',
      stoppedBy: clock.stoppedBy,
      zone: freeze({ top: clock.zone[0], bottom: clock.zone[1] }),
      covered: freeze([]),
      text: freeze(
        clock.texts.map(({ node, letters, credited }) =>
          freeze({
            node,
            letters,
            credited: freeze(credited.map(([s, e]) => freeze([s, e] as const))),
          }),
        ),
      ),
      letters: freeze({ total: clock.letters, credited: clock.credited }),
      config: settings,
    } as const)
  }

  return {
    start,
    stop,
    configure,
    subscribe: emitter.subscribe,
    getMetrics,
    inspect,
    get isRunning() {
      return !!controller
    },
  }
}
