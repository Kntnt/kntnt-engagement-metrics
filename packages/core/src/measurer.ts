import { createClock, metrics, nextEvent, settle } from './clock.js'
import { resolveConfig } from './config.js'
import { coveredStrips, sameStrips } from './coverage.js'
import { type Measured, measure } from './geometry.js'
import { type Presence, watchPresence } from './presence.js'
import { createEmitter, createReporting, milestones, nextMilestone, summary } from './reporting.js'
import {
  coverageChecked,
  createScroll,
  releaseCheckAt,
  scrollEndChecks,
  scrollEnded,
  scrolled,
} from './scroll.js'
import { sightChanged } from './sight.js'
import { createSightPause, reported, resumeAt, resumed, transitioned } from './sight-pause.js'
import { supported } from './support.js'
import { findText, type Text } from './text.js'
import type { Config, Inspection, Measurer, Metrics } from './types.js'
import type { Strip } from './zone.js'

/**
 * Milliseconds after the last change inside the text root before
 * config.observe finds the text again (`docs/algorithm.md`, *Text added
 * later*).
 */
const rescanDelay = 500

/**
 * The intersection observer's thresholds (ADR-0016). A box shows when more
 * than half of its width does, so it reports a box crossing half, and just
 * above half, so that one that stopped at exactly half is reported as it
 * moves on. In Chromium a box that only touches the edge of a clip counts as
 * intersecting at a ratio of 0, so a slide moved from in sight to beside it
 * crossed no threshold of 0. One just above 0 is crossed. The ratios are
 * shares of the box's area, so a box wider than its space, or partly
 * clipped from top to bottom, can come into sight or leave it at another
 * ratio. It is then noticed at the next measurement, or at the observer's
 * first reports after a pause for a transform transition, which compare
 * every box with the latest measurement. A known limit.
 */
const thresholds = [0.001, 0.5, 0.501]

/**
 * The intersection observer's root margin: the window, stretched far above
 * and below it. Text that keeps its place sideways then keeps its ratio as
 * the window scrolls, so scrolling reports nothing, and Chromium can skip
 * the computation. The window's sides are kept, for text beside them is out
 * of sight. The margin does not quiet a box that scrolls on its own, the
 * page's frame among them: the box clips what the observer sees, so text
 * that scrolls across its edges is reported. Such text keeps its place
 * sideways, so its reports agree with the latest measurement.
 */
const rootMargin = '100000px 0px'

/** The settings that `start()` and `rescan()` find the text with. */
const finding = ['root', 'text', 'exclude', 'observe'] as const

// What update() does besides settling, setting the timer and emitting the
// milestones reached: flags, combined with |, so that each call names what
// it asks for.
/** Measure the geometry first, unless the page is hidden. */
const remeasure = 1
/** Check for covered text, unless the page is hidden. */
const recheck = 2
/** Called by the timer, which runs the periodic covered-text check when it is due. */
const timed = 4

/**
 * Creates a measurer with `config` merged over the defaults. It does not
 * start measuring until `start()` is called.
 *
 * @param config - Settings that differ from the defaults. An invalid one
 *   keeps its default, with a warning (`docs/api-contracts.md`, *Config*).
 * @returns The measurer, not yet started.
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
  // Set while start() waits for the document to be parsed, so that stop()
  // can cancel the wait.
  let waiting: AbortController | undefined
  let observer: ResizeObserver | undefined
  // Tells when text comes into sight sideways or leaves it without any
  // change in size, as a slide or a panel moved by a transform does.
  let sight: IntersectionObserver | undefined
  // While transitions move boxes by a transform, nothing is observed for
  // sight, for no more than the guard's time at a time.
  let pause = createSightPause()
  // The page's frame whose size the observer watches, if any.
  let watchedFrame: Element | undefined
  let presence: Presence | undefined
  let scroll = createScroll(false)
  // The single timer (ADR-0006), and the time it is due.
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Number.POSITIVE_INFINITY
  // When the latest update found the timer due, leaving out when sight is
  // to be observed again, which transitions move between updates without a
  // settle.
  let dueExceptSight = Number.POSITIVE_INFINITY
  let view: Measured = { scrollY: 0, windowHeight: 0, maxScroll: 0, sights: new Map() }
  // Covered strips in window coordinates, and when they were last checked.
  let covered: Strip[] = []
  let checked = Number.NEGATIVE_INFINITY
  // With config.observe: what watches the text root for added text, and
  // when the text is to be found again.
  let mutations: MutationObserver | undefined
  let rescanAt = Number.POSITIVE_INFINITY

  /** Whether the page is visible. While it is hidden, the core does no work. */
  const shown = () => document.visibilityState === 'visible'

  /**
   * Settles the clock to now, sets the timer for its next event and emits the
   * milestones now reached. Every event handler calls it, so there is no loop.
   *
   * @param flags - `remeasure`, `recheck` or `timed`, combined with `|`.
   */
  const update = (flags = 0) => {
    if (!controller) return
    const visible = shown()
    const now = performance.now()
    const { readingSpeed, readingZone } = settings
    const present = presence?.present ?? true
    const { fastScrollUntil } = scroll
    const moment = () => ({
      ...view,
      now,
      visible,
      present,
      fastScrollUntil,
      readingSpeed,
      readingZone,
      covered,
    })
    settle(clock, moment())
    // The measurement and the check come after the settle, so the time until
    // now is credited to the text as it was laid out and covered: a part
    // shown or hidden moves the credit of its element (ADR-0016). Each later
    // settle credits nothing more, and applies what changed from now on. No
    // layout is read while the page is hidden. Showing it again calls this
    // with remeasure, which catches up on any change in between.
    if (visible && flags & remeasure) {
      view = measure(clock.texts)
      follow()
      settle(clock, moment())
    }
    if (visible && checkNow(flags, now)) {
      checked = now
      coverageChecked(scroll)
      const strips = coveredStrips(clock.texts, view, clock.zone)
      // Most checks find the strips as they were. Settling again would then
      // compute just what the settle before the check did.
      if (!sameStrips(strips, covered)) {
        covered = strips
        settle(clock, moment())
      }
    }
    const current = metrics(clock)
    const reached = milestones(reporting, current, settings)
    dueExceptSight = dueAt(now, visible, current)
    reschedule(now, visible)
    // Last, so that a receiver that calls back into the measurer, even to
    // stop it, finds its state complete.
    for (const report of reached) emitter.emit(report)
  }

  /**
   * When the timer is next due, as of a settle at `now`. The next milestone
   * comes after some time of running clock, and the next check after
   * coverageInterval. Where the browser lacks scrollend, the timer also ends
   * a scroll. It runs the check that waits for a fast scroll's release, also
   * when something else stops the clock by then, and finds text added to the
   * page, but neither while the page is hidden, where the core does no work:
   * showing the page sets it again.
   */
  const dueAt = (now: number, visible: boolean, current: Metrics): number => {
    const next = nextEvent(
      clock,
      settings.readingSpeed,
      nextMilestone(reporting, current, clock.letters, settings),
      checked + settings.coverageInterval - now,
    )
    const never = Number.POSITIVE_INFINITY
    const release = visible ? releaseCheckAt(scroll) : never
    const added = visible ? rescanAt : never
    return Math.min(now + next, scroll.ends, release, added)
  }

  /**
   * Whether update() checks for covered text (ADR-0003). It does when asked:
   * at start, when a scroll ends and when the window changes size. The timer
   * checks when a fast scroll is released, if a scroll ended during it. It
   * also checks every coverageInterval while the clock runs, to catch a
   * banner or a pop-up that opens or closes while the visitor reads, and
   * while covered text is all that stops the clock, to catch one closing
   * over the text left in the zone, which nothing else on the page
   * announces. Only the timer checks when one is due: the scroll handler,
   * getMetrics() and the other handlers do arithmetic only, and leave it to
   * the timer, which is set for it.
   */
  const checkNow = (flags: number, now: number): boolean =>
    !!(flags & recheck) ||
    (!!(flags & timed) &&
      (now >= releaseCheckAt(scroll) ||
        ((!clock.stoppedBy || clock.coveredOnly) && now >= checked + settings.coverageInterval)))

  /**
   * Settles and emits a summary of the reading time not yet reported, if a
   * whole second is due. Runs whenever the visitor may not come back: the
   * page is hidden or left, or the page view ends (ADR-0009).
   */
  const summarise = () => {
    if (!controller) return
    update()
    const report = summary(reporting, metrics(clock), settings)
    if (report) emitter.emit(report)
  }

  /**
   * The end of a scroll settles the clock and checks for covered text, or,
   * during a fast scroll, leaves the check for the release, which the timer
   * is set for.
   */
  const scrollEnd = () => update(scrollEndChecks(scroll, performance.now()) ? recheck : 0)

  /**
   * Sets the timer for the earliest of what the latest update found due and
   * when sight is to be observed again (ADR-0016). Transitions change the
   * latter between updates, and only reschedule, without a settle. Sight is
   * not observed again by the timer while the page is hidden, where the core
   * does no work: showing the page sets it.
   *
   * @param now - `performance.now()`.
   * @param visible - Whether the page is visible.
   */
  const reschedule = (now: number, visible: boolean) => {
    if (!controller) return
    schedule(now, Math.min(dueExceptSight, visible ? resumeAt(pause) : Number.POSITIVE_INFINITY))
  }

  const schedule = (now: number, next: number) => {
    // The next event stays put as the clock runs, so getMetrics() and
    // inspect(), which settle, keep the timer unless the state changed.
    if (Math.round(next) === Math.round(due)) return
    clearTimeout(timer)
    due = next
    if (next === Number.POSITIVE_INFINITY) return
    // Rounded up, so that the text has run out when the timer fires. At
    // least 1 ms, because rounding can leave a milestone or the next check a
    // hair away, too close for performance.now() to tell apart: a timer due
    // at once would find nothing due, and under a fake clock it would fire
    // again forever.
    timer = setTimeout(fire, Math.max(1, Math.ceil(next - now)))
  }

  const fire = () => {
    due = Number.POSITIVE_INFINITY
    const now = performance.now()
    if (now >= resumeAt(pause)) {
      resumed(pause)
      observeSight()
    }
    if (now >= rescanAt) rescan()
    else if (scrollEnded(scroll, now)) scrollEnd()
    else update(timed)
  }

  /**
   * Observes whether the text and each of its parts are in sight. The
   * observer's first reports are compared with the latest measurement, as
   * all its reports are, so text that came into sight or left it while
   * nothing was observed is measured then (ADR-0016).
   */
  const observeSight = () => {
    for (const text of clock.texts) {
      for (const node of [text.node, ...text.parts.keys()]) sight?.observe(node)
    }
  }

  /**
   * Asks the pause about what happened now, disconnects the sight observer
   * if it pauses sight, and sets the timer for when sight is to be observed
   * again (ADR-0016). Without a settle: what happens to sight changes the
   * timer only.
   *
   * @param pauses - Asks the pause, given `performance.now()`. True if sight
   *   is to be paused now.
   */
  const pauseSight = (pauses: (now: number) => boolean) => {
    const now = performance.now()
    if (pauses(now)) sight?.disconnect()
    reschedule(now, shown())
  }

  /**
   * While a transition moves a box by a transform, nothing is observed for
   * sight (ADR-0016). Chromium runs the main thread on every frame of such a
   * transition while anything is observed, which it otherwise runs on the
   * compositor alone, whatever is observed. Text that the transition moves
   * into sight or out of it is noticed when the last one ends, instead of
   * when it crosses half. The timer observes again, at once once the last
   * one has ended, and after pauseLimit at the latest. A transition
   * restarted, whose cancel and new run come in the same frame, thus only
   * moves the timer.
   *
   * @param event - A `transitionrun`, `transitionend` or `transitioncancel`
   *   on the document or any element in it.
   */
  const transition = (event: Event) =>
    pauseSight((now) => transitioned(pause, event as TransitionEvent, now))

  /**
   * Observes the size of the page's frame as of the latest measurement too,
   * so that a bar that appears or collapses, resizing the frame but not the
   * text, re-measures the frame's box, which the reading zone ends at
   * (ADR-0016). A frame is observed only when it is new: observing an
   * element again reports its size again, which would measure again without
   * end.
   */
  const follow = () => {
    const node = view.frame?.node
    if (!node || node === watchedFrame) return
    watchedFrame = node
    observer?.observe(node)
  }

  /**
   * Observes the sizes of the document, the text root, the text and the
   * page's frame, so that anything that can move the text or the frame
   * re-measures it, and whether the text and its parts are in sight
   * (ADR-0016). With config.observe, it also watches the text root for added
   * text.
   */
  const watch = (root: Element) => {
    observer?.disconnect()
    sight?.disconnect()
    for (const node of [document.documentElement, root, ...clock.texts.map((text) => text.node)]) {
      observer?.observe(node)
    }
    if (!pause.paused) observeSight()
    watchedFrame = undefined
    follow()
    mutations?.disconnect()
    if (!settings.observe) return
    // Debounced, so that a burst of changes, such as a list rendered item by
    // item, finds the text once. The single timer waits for the last change.
    mutations ??= new MutationObserver(() => {
      rescanAt = performance.now() + rescanDelay
      update()
    })
    mutations.observe(root, { childList: true, subtree: true })
  }

  /**
   * Listens for each of `types` on `target` while the page view runs. Every
   * listener is passive and tied to the page view's signal, so that stop()
   * removes it with the rest.
   *
   * @param target - The window, the document or an element.
   * @param types - The types of the events.
   * @param handler - What each event calls.
   * @param capture - Whether to listen in the capture phase.
   */
  const listen = (
    target: EventTarget,
    types: string[],
    handler: (event: Event) => void,
    capture = false,
  ) => {
    for (const type of types) {
      target.addEventListener(type, handler, { capture, passive: true, signal: controller?.signal })
    }
  }

  /**
   * Listens to the page for what moves the text, hides the page or ends the
   * page view.
   */
  const listenToPage = () => {
    // The handler does arithmetic only, and settles at most once per
    // scrollAverage, at the speed samples.
    listen(window, ['scroll'], () => {
      const now = performance.now()
      view.scrollY = window.scrollY
      // A scroll is the visitor using the page, also in a window without focus.
      presence?.use()
      if (scrolled(scroll, now, view.scrollY, settings)) update()
    })
    listen(window, ['scrollend'], scrollEnd)
    // Anything that can move the text re-measures it. A new window size can
    // also move or resize whatever covers the text.
    listen(window, ['resize'], () => update(remeasure | recheck))
    // A page restored from the back/forward cache continues its page view,
    // with the milestones already emitted kept, and the hidden time is never
    // credited. On a first load, pageshow comes after every load listener,
    // also the page's own, which may clip or move text without changing any
    // size, where neither observer would notice.
    listen(window, ['load', 'pageshow'], () => update(remeasure))
    listen(document, ['visibilitychange'], () =>
      document.visibilityState === 'hidden' ? summarise() : update(remeasure),
    )
    // Covers a page that is closed without being hidden first. One that is
    // hidden as well sends nothing twice, because only unreported seconds go.
    listen(window, ['pagehide'], summarise)
  }

  /**
   * Sets up the observer that tells when text comes into sight sideways or
   * leaves it without any change in size, and the listeners that pause it
   * while transitions move boxes by a transform (ADR-0016). It observes
   * nothing until watch() tells it what.
   */
  const watchSight = () => {
    // No transition is known to run yet.
    pause = createSightPause()
    // In the capture phase, so that a page that stops a transition's events
    // at its element does not hide them.
    listen(document, ['transitionrun', 'transitionend', 'transitioncancel'], transition, true)
    // Measured again only where a report disagrees with the latest
    // measurement (ADR-0016). Reports come when a box crosses a threshold,
    // whether or not it showed then, and also at the start, and most say
    // what the measurement found. Those of text that scrolls across the
    // edges of a box that scrolls on its own all do, which is why scrolling
    // inside such a box is not followed.
    sight = new IntersectionObserver(
      (entries) => {
        // Having reported, the observer has observed for real since the
        // latest pause, and a transition that started meanwhile pauses it.
        pauseSight((now) => reported(pause, now))
        if (entries.some((entry) => sightChanged(entry, view.sights.get(entry.target), view))) {
          update(remeasure)
        }
      },
      { rootMargin, threshold: thresholds },
    )
  }

  /**
   * Whether start() waits for the document to be parsed, because the text
   * must be on the page before it is found. Started while the document is
   * still being parsed, as by a script tag in the head without defer, the
   * page view starts once it has been, unless stop() comes first. Started
   * again meanwhile, it still starts once.
   *
   * @returns True if start() waits, to be called again once the document
   *   has been parsed.
   */
  const waitsForParsing = (): boolean => {
    waiting?.abort()
    if (document.readyState !== 'loading') return false
    waiting = new AbortController()
    document.addEventListener('DOMContentLoaded', start, { once: true, signal: waiting.signal })
    return true
  }

  const start = () => {
    // An older browser is not measured, and nothing is said (ADR-0005).
    if (controller || !supported() || waitsForParsing()) return
    const { root, texts } = findText(settings)
    clock = createClock(texts, performance.now())
    // A new page view re-arms the threshold and every milestone.
    reporting = createReporting()
    // Without text, nothing is registered and nothing is reported.
    if (!texts.length) return
    controller = new AbortController()
    presence = watchPresence(controller.signal, update)
    scroll = createScroll(!('onscrollend' in window))
    listenToPage()
    observer = new ResizeObserver(() => update(remeasure))
    watchSight()
    // Measured before watching, which watches the frame it finds.
    view = measure(texts)
    watch(root)
    document.fonts?.ready.then(() => update(remeasure))
    covered = []
    checked = Number.NEGATIVE_INFINITY
    rescanAt = Number.POSITIVE_INFINITY
    update(recheck)
  }

  const stop = () => {
    waiting?.abort()
    summarise()
    controller?.abort()
    observer?.disconnect()
    sight?.disconnect()
    mutations?.disconnect()
    clearTimeout(timer)
    controller = undefined
    due = Number.POSITIVE_INFINITY
  }

  /**
   * Finds the text again within the same page view (`docs/algorithm.md`,
   * *Text added later*). Text still on the page keeps its credit, new text
   * starts uncredited, and removed text takes its letters and its credit
   * with it. Reading time and what has been reported stay.
   */
  const rescan = () => {
    if (!controller) return
    rescanAt = Number.POSITIVE_INFINITY
    // Credit the time so far to the text as it was.
    update()
    const { root, texts } = findText(settings)
    // Text still on the page keeps its credit, also credit waiting for a
    // part to be shown again (ADR-0016).
    const old = new Map(clock.texts.map((text) => [text.node, text]))
    for (const text of texts) {
      const { letters = 0, credited = [], waiting = 0 } = old.get(text.node) ?? {}
      Object.assign(text, { letters, credited, waiting })
    }
    // Measured at once, also while the page is hidden, as at start: until
    // then, the new text would count as above the lowest point seen. It is
    // measured before the clock counts the credit, which the measurement
    // keeps within the letters of text that has lost some.
    view = measure(texts)
    const { readingTime, lowest } = clock
    clock = Object.assign(createClock(texts, performance.now()), { readingTime, lowest })
    watch(root)
    update()
  }

  const configure = (input: Partial<Config>) => {
    // Credit the time so far at the old settings, then apply the new ones.
    update()
    const old = settings
    settings = resolveConfig(input, settings)
    // The settings that decide what the text is, and whether to watch for
    // more of it, take effect by finding the text again.
    if (finding.some((key) => settings[key] !== old[key])) rescan()
    else update()
  }

  const getMetrics = (): Metrics => {
    update()
    return metrics(clock)
  }

  const inspect = (): Inspection => {
    update()
    const freeze = Object.freeze
    return freeze({
      metrics: metrics(clock),
      clock: controller && !clock.stoppedBy ? 'running' : 'stopped',
      stoppedBy: clock.stoppedBy,
      zone: freeze({ top: clock.zone[0], bottom: clock.zone[1] }),
      covered: freeze(covered.map(([top, bottom]) => freeze([top, bottom] as const))),
      text: freeze(
        clock.texts.map(({ node, letters, top, height, credited }) =>
          freeze({
            node,
            letters,
            // Cached in document coordinates, given in window coordinates
            // like the zone and the covered strips.
            box: freeze({ top: top - view.scrollY, bottom: top - view.scrollY + height }),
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
    // A single-page app's new view is a new page view: the old one ends with
    // its summary, and start() finds the text again with every state cleared
    // and the threshold and every milestone re-armed.
    reset() {
      stop()
      start()
    },
    rescan,
    configure,
    subscribe: emitter.subscribe,
    getMetrics,
    inspect,
    get isRunning() {
      return !!controller
    },
  }
}
