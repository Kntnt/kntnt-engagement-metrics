import { createClock, metrics, nextEvent, settle } from './clock.js'
import { resolveConfig } from './config.js'
import { measure, type View } from './geometry.js'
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
  // Set while a page view runs. Every listener is tied to its signal.
  let controller: AbortController | undefined
  let observer: ResizeObserver | undefined
  // The single timer (ADR-0006), and the time it is due.
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Number.POSITIVE_INFINITY
  let view: View = { scrollY: 0, windowHeight: 0, maxScroll: 0 }

  /**
   * Settles the clock to now and sets the timer for its next event. Every
   * event handler calls it, so there is no loop.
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
    schedule(now, now + nextEvent(clock, readingSpeed))
  }

  const schedule = (now: number, next: number) => {
    // The next event stays put as the clock runs, so getMetrics() and
    // inspect(), which settle, keep the timer unless the state changed.
    if (Math.round(next) === Math.round(due)) return
    clearTimeout(timer)
    due = next
    if (next === Number.POSITIVE_INFINITY) return
    // Rounded up, so that the text has run out when the timer fires.
    timer = setTimeout(fire, Math.ceil(next - now))
  }

  const fire = () => {
    due = Number.POSITIVE_INFINITY
    update()
  }

  const start = () => {
    if (controller) return
    const { root, texts } = findText(settings)
    clock = createClock(texts, performance.now())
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
    // Anything that can move the text re-measures it.
    listen(window, ['resize', 'load'], () => update(true))
    listen(document, ['visibilitychange'], () => update(true))
    observer = new ResizeObserver(() => update(true))
    for (const node of [document.documentElement, root, ...texts.map((text) => text.node)]) {
      observer.observe(node)
    }
    document.fonts?.ready.then(() => update(true))
    view = measure(texts)
    update()
  }

  const stop = () => {
    update()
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
    getMetrics,
    inspect,
    get isRunning() {
      return !!controller
    },
  }
}
