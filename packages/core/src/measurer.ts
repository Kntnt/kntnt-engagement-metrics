import { createClock, metrics, nextEvent, settle } from './clock.js'
import { resolveConfig } from './config.js'
import { coveredStrips, sameStrips } from './coverage.js'
import { callDocument, fromDocument } from './dom.js'
import { type Measured, measure } from './geometry.js'
import type { Interval } from './interval-set.js'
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
import { supported } from './support.js'
import { findText, type Text } from './text.js'
import type { Config, Inspection, Measurer, Metrics, MilestoneReport } from './types.js'
import { guard } from './warn.js'
import type { Strip } from './zone.js'

/**
 * Milliseconds after the last change inside the text root before
 * config.observe finds the text again (`docs/algorithm.md`, *Text added
 * later*).
 */
const rescanDelay = 500

/**
 * Milliseconds after a measurement before a change in size measures the
 * geometry again (`docs/algorithm.md`, *Geometry*). An element whose size
 * animates reports a change every frame, and each measurement reads the
 * layout of all the text. Within this time a change waits, and one
 * measurement takes every change in it. It is scrollAverage's default, so
 * that the credit it places on the old layout is of the size a slow scroll
 * already places a few pixels off.
 */
const remeasureDelay = 200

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
  // The options of every listener of the page view, with its signal.
  let options: AddEventListenerOptions | undefined
  // Set while start() waits for the document to be parsed, so that stop()
  // can cancel the wait.
  let waiting: AbortController | undefined
  let observer: ResizeObserver | undefined
  // The page's frame whose size the observer watches, if any, and the text
  // root, which it watches on its own account.
  let watchedFrame: Element | undefined
  let watchedRoot: Element | undefined
  let presence: Presence | undefined
  let scroll = createScroll(false)
  // The single timer (ADR-0006), and the time it is due.
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Infinity
  let view: Measured = { scrollY: 0, windowHeight: 0, maxScroll: 0 }
  // Covered strips in window coordinates, and when they were last checked.
  let covered: Strip[] = []
  let checked = -Infinity
  // With config.observe: what watches the text root for added text, and
  // when the text is to be found again.
  let mutations: MutationObserver | undefined
  let rescanAt = Infinity
  // When the geometry was last measured, and when a measurement that waits
  // for a change in size is due.
  let measured = -Infinity
  let remeasureAt = Infinity

  /** Whether the page is visible. While it is hidden, the core does no work. */
  const shown = () => fromDocument('visibilityState') === 'visible'

  /**
   * Settles the clock to now, sets the timer for its next event and emits the
   * milestones now reached. Every event handler calls it, so there is no loop,
   * and it is guarded, as start, stop and rescan are, so that no error
   * reaches the page from them.
   *
   * @param flags - `remeasure`, `recheck` or `timed`, combined with `|`.
   */
  const update = guard((flags: number = 0) => {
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
    if (visible && (flags & remeasure || waitsNoLonger(flags, now))) {
      measureText(clock.texts, now)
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
    schedule(now, dueAt(now, visible, current))
    // Last, so that a receiver that calls back into the measurer, even to
    // stop it, finds its state complete.
    emitMilestones(reached)
  })

  /**
   * Emits the milestones that a settle reached, in order, while the page
   * view that reached them runs. A receiver or a listener that stops or
   * resets the measurer ends the page view, and the milestones after it
   * would reach the add-ons after its end, to be held into the next one.
   */
  const emitMilestones = (reached: MilestoneReport[]) => {
    const running = controller
    for (const report of reached) {
      if (controller !== running) return
      emitter.emit(report)
    }
  }

  /**
   * When the timer is next due, as of a settle at `now`. The next milestone
   * comes after some time of running clock, and the next check after
   * coverageInterval. Where the browser lacks scrollend, the timer also ends
   * a scroll. It runs the check that waits for a fast scroll's release, also
   * when something else stops the clock by then, finds text added to the
   * page and runs a measurement that waits for a change in size, but none of
   * them while the page is hidden, where the core does no work: showing the
   * page sets it again, and measures at once.
   */
  const dueAt = (now: number, visible: boolean, current: Metrics): number => {
    const next = nextEvent(
      clock,
      settings.readingSpeed,
      nextMilestone(reporting, current, clock.letters, settings),
      checked + settings.coverageInterval - now,
    )
    const whileShown = visible ? Math.min(releaseCheckAt(scroll), rescanAt, remeasureAt) : Infinity
    return Math.min(now + next, scroll.ends, whileShown)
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
   * Whether update() runs the measurement that waits for a change in size,
   * if one does: when the timer is due for it, and before any check for
   * covered text, which would otherwise hit-test the text where it was.
   */
  const waitsNoLonger = (flags: number, now: number): boolean =>
    remeasureAt < Infinity && ((!!(flags & timed) && now >= remeasureAt) || checkNow(flags, now))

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

  const schedule = (now: number, next: number) => {
    // The next event stays put as the clock runs, so getMetrics() and
    // inspect(), which settle, keep the timer unless the state changed.
    if (Math.round(next) === Math.round(due)) return
    clearTimeout(timer)
    due = next
    if (next === Infinity) return
    // Rounded up, so that the text has run out when the timer fires. At
    // least 1 ms, because rounding can leave a milestone or the next check a
    // hair away, too close for performance.now() to tell apart: a timer due
    // at once would find nothing due, and under a fake clock it would fire
    // again forever. At most 2^31 − 1 ms, about 24.8 days, the longest delay
    // a browser takes: it reads the delay as a 32-bit integer, and a longer
    // one, as from a huge scrollRelease or coverageInterval, wraps around and
    // fires at once, again and again. A timer that fires before the event
    // finds nothing due and is set again for the rest.
    timer = setTimeout(fire, Math.min(2 ** 31 - 1, Math.max(1, Math.ceil(next - now))))
  }

  const fire = guard(() => {
    due = Infinity
    const now = performance.now()
    // A rescan due while the page is hidden waits until it is shown, as the
    // core does no work then: the timer may still fire to end a scroll, and
    // showing the page sets it for the rescan.
    if (now >= rescanAt && shown()) rescan()
    else if (scrollEnded(scroll, now)) scrollEnd()
    else update(timed)
  })

  /**
   * Measures the geometry of `texts` (`docs/algorithm.md`, *Geometry*), which
   * a measurement that waits for a change in size then no longer needs to.
   *
   * @param texts - The text to measure.
   * @param now - `performance.now()`.
   * @param root - The text root, whose size the observer watches with the
   *   text's, so that the measurement keeps it: by default the one watched
   *   now, and the one just found when the text is found again.
   */
  const measureText = (texts: Text[], now: number, root = watchedRoot) => {
    view = measure(texts, root)
    measured = now
    remeasureAt = Infinity
  }

  /**
   * A change in size measures the geometry again (ADR-0016), at once unless
   * the latest measurement is less than remeasureDelay old. Then one
   * measurement waits until that much after the latest, for the timer, so
   * that an element whose size animates for ever, reporting a change every
   * frame, measures the text at most five times a second instead of once a
   * frame. Only the first change in a wait settles, to set the timer for
   * it: the others do no work.
   */
  const resized = () => {
    if (performance.now() >= measured + remeasureDelay) update(remeasure)
    else if (remeasureAt === Infinity) {
      remeasureAt = measured + remeasureDelay
      update()
    }
  }

  /**
   * The size observer's callback. A report is a change in size only when an
   * element's border box differs from the one the latest measurement read
   * (#58). The observer reports each element with a box once after it
   * begins to watch it, whether its size changed or not, and in Chromium 159
   * that report came after the measurements at load and measured all the
   * text once more. A size that changed after the measurement differs, even
   * when it changed before that first report, and so does the first size of
   * text that had no box, as a closed accordion has none. Where the two
   * sizes are read differently, as under a transform, which the measured box
   * includes and the report leaves out, or in a vertical writing mode, where
   * they are crossed, every report measures, as before. Guarded, as every
   * entry point is, since it reads the browser's entries.
   */
  const reported = guard((entries: ResizeObserverEntry[]) => {
    const changed = ({ target, borderBoxSize: [box] }: ResizeObserverEntry) =>
      view.sizes?.get(target) !== `${box?.inlineSize} ${box?.blockSize}`
    if (entries.some(changed)) resized()
  })

  /**
   * Observes the size of the page's frame as of the latest measurement too,
   * so that a bar that appears or collapses, resizing the frame but not the
   * text, re-measures the frame's box, which the reading zone ends at
   * (ADR-0016). A frame is observed only when it is new: observing an
   * element again reports its size again, which would measure again without
   * end. A former frame is no longer observed: it holds none of the text,
   * and each change in its size would measure all of it for nothing. The
   * text root, which a frame may be, is observed on its own account. The
   * document never is the frame, and nor is a text element, for the frame
   * lies around the text.
   */
  const follow = () => {
    const node = view.frame?.node
    if (node === watchedFrame) return
    if (watchedFrame && watchedFrame !== watchedRoot) observer?.unobserve(watchedFrame)
    watchedFrame = node
    if (node) observer?.observe(node)
  }

  /**
   * Observes the sizes of the document, the text root, the text and the
   * page's frame, so that anything that can move the text or the frame
   * re-measures it (ADR-0016). With config.observe, it also watches the text
   * root for added text.
   */
  const watch = (root: Element) => {
    observer?.disconnect()
    for (const node of [
      fromDocument('documentElement'),
      root,
      ...clock.texts.map((text) => text.node),
    ]) {
      observer?.observe(node)
    }
    watchedRoot = root
    watchedFrame = undefined
    follow()
    mutations?.disconnect()
    if (!settings.observe) return
    // Debounced, so that a burst of changes, such as a list rendered item by
    // item, finds the text once. The single timer waits for the last change.
    // While the page is hidden, the core does no work: showing it sets the
    // timer for the rescan. Guarded, as every entry point is, since it asks
    // the document outside update().
    mutations ??= new MutationObserver(
      guard(() => {
        rescanAt = performance.now() + rescanDelay
        if (shown()) update()
      }),
    )
    // Only elements added or removed, and no other change: the options have
    // no prototype, from which the browser would read attributes or
    // characterData, left out, where a script could have set them.
    mutations.observe(root, {
      __proto__: null,
      childList: true,
      subtree: true,
    } as MutationObserverInit)
  }

  /**
   * Listens for each of `types` on `target` while the page view runs, with
   * the page view's options. The document's addEventListener is read from
   * its prototype (see dom.ts), and the handler is guarded, so that no error
   * reaches the page from it.
   *
   * @param target - The window or the document.
   * @param types - The types of the events.
   * @param handler - What each event calls.
   */
  const listen = (target: EventTarget, types: string[], handler: () => void) => {
    const add = target === document ? fromDocument('addEventListener') : target.addEventListener
    const guarded = guard(handler)
    for (const type of types) {
      Reflect.apply(add, target, [type, guarded, options])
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
    // size, where the size observer would not notice.
    listen(window, ['load', 'pageshow'], () => update(remeasure))
    listen(document, ['visibilitychange'], () => (shown() ? update(remeasure) : summarise()))
    // Covers a page that is closed without being hidden first. One that is
    // hidden as well sends nothing twice, because only unreported seconds go.
    listen(window, ['pagehide'], summarise)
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
    if (fromDocument('readyState') !== 'loading') return false
    waiting = new AbortController()
    callDocument('addEventListener', 'DOMContentLoaded', start, {
      __proto__: null,
      once: true,
      signal: waiting.signal,
    } as AddEventListenerOptions)
    return true
  }

  const start = guard(() => {
    // An older browser is not measured, and nothing is said (ADR-0005).
    if (controller || !supported() || waitsForParsing()) return
    const { root, texts } = findText(settings)
    clock = createClock(texts, performance.now())
    // A new page view re-arms the threshold and every milestone.
    reporting = createReporting()
    // Without text, nothing is registered and nothing is reported.
    if (!texts.length) return
    controller = new AbortController()
    // Every listener of the page view is passive and tied to its signal, so
    // that stop() removes it with the rest. The options have no prototype,
    // because the browser reads a member that is left out from
    // Object.prototype, where a once: true would remove each listener after
    // its first event.
    options = {
      __proto__: null,
      passive: true,
      signal: controller.signal,
    } as AddEventListenerOptions
    presence = watchPresence(options, update)
    // Asked of the prototype, for a name in the page would put an element in
    // window.onscrollend where the browser has none.
    scroll = createScroll(!('onscrollend' in Document.prototype))
    listenToPage()
    observer = new ResizeObserver(reported)
    // Measured before watching, which watches the frame it finds.
    measureText(texts, performance.now(), root)
    watch(root)
    // Fonts that load may move the text, so it is measured again when they
    // have loaded, by this page view only. While fonts load, fonts.ready is
    // one promise, and each page view that a reset() ends meanwhile would
    // otherwise measure the one running then once more.
    const running = controller
    fromDocument('fonts')?.ready.then(() => controller === running && update(remeasure))
    covered = []
    checked = -Infinity
    rescanAt = Infinity
    update(recheck)
  })

  const stop = guard(() => {
    waiting?.abort()
    summarise()
    // Read after the summary: a receiver of it that stops the page view
    // has ended it already, and one that resets it has started another,
    // which ends here.
    const ended = controller
    controller?.abort()
    observer?.disconnect()
    mutations?.disconnect()
    clearTimeout(timer)
    controller = undefined
    due = Infinity
    // After the summary, so that a receiver of it still finds the text. The
    // measurer then lets go of the text, its root and the frame, which a
    // page may remove, as a single-page app removes a view: kept here, they
    // could not be freed, and a script that comes later could read them.
    // The figures stay, as summed at the last settle, until start() finds
    // the text again.
    clock.texts.length = 0
    view.frame = watchedFrame = watchedRoot = undefined
    // Tells the add-ons that the page view has ended, so that they send or
    // drop what waits for their tool, as when the page is left: an earlier
    // view's reports must not reach a tool that becomes ready on a later
    // one. It is a DOM event and not a report, because an add-on built for
    // two kinds of report would send a third as one of them. Last, so that
    // a listener that calls back into the measurer finds its state
    // complete. When a receiver or a listener stops the page view during a
    // report, the emitter first ends that report's delivery, so that no
    // report of the page view comes after its end.
    if (ended) emitter.end()
  })

  /**
   * Finds the text again within the same page view (`docs/algorithm.md`,
   * *Text added later*). Text still on the page keeps its credit, new text
   * starts uncredited, and removed text takes its letters and its credit
   * with it. Reading time and what has been reported stay.
   */
  const rescan = guard(() => {
    const running = controller
    if (!running) return
    rescanAt = Infinity
    // Credit the time so far to the text as it was. It may emit milestones,
    // and a receiver that stops the page view, or resets it, leaves nothing
    // here to find or watch: stop() has removed every observer.
    update()
    if (controller !== running) return
    const { root, texts } = findText(settings)
    // Text still on the page keeps its credit, also credit waiting for a
    // part to be shown again (ADR-0016). New text keeps what findText()
    // gave it, no credit: copied from an empty object, its credit would be
    // read from Object.prototype, where a script or a prototype pollution
    // bug could have put some.
    const old = new Map(clock.texts.map((text) => [text.node, text]))
    for (const text of texts) {
      const kept = old.get(text.node)
      if (kept) {
        Object.assign(text, {
          letters: kept.letters,
          credited: kept.credited,
          waiting: kept.waiting,
        })
      }
    }
    // Measured at once, also while the page is hidden, as at start: until
    // then, the new text would count as above the lowest point seen. It is
    // measured before the clock counts the credit, which the measurement
    // keeps within the letters of text that has lost some.
    measureText(texts, performance.now(), root)
    const { readingTime, lowest } = clock
    clock = Object.assign(createClock(texts, performance.now()), { readingTime, lowest })
    watch(root)
    update()
  })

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
    // Frozen copies of the strips and intervals the measurer keeps, so that
    // the page can change neither.
    const frozen = (list: readonly (Strip | Interval)[]) =>
      freeze(list.map(([start, end]) => freeze([start, end] as const)))
    return freeze({
      metrics: metrics(clock),
      clock: controller && !clock.stoppedBy ? 'running' : 'stopped',
      stoppedBy: clock.stoppedBy,
      zone: freeze({ top: clock.zone[0], bottom: clock.zone[1] }),
      covered: frozen(covered),
      // Text removed from the page is left out, so that a script that comes
      // later cannot read it here. Its credit stays until a rescan, as it
      // may be attached again, as a tab panel is. Only text in the page's
      // own document tree is kept: text moved into another document, as an
      // app may keep a view off the page, or into a shadow root is still
      // connected, and would hand out the document or the root it is in.
      // Asked through the prototype, for a name in the page can take the
      // place of the document's contains (see dom.ts).
      text: freeze(
        clock.texts
          .filter(({ node }) => callDocument('contains', node))
          .map(({ node, letters, top, height, credited }) =>
            freeze({
              node,
              letters,
              // Cached in document coordinates, given in window coordinates
              // like the zone and the covered strips.
              box: freeze({ top: top - view.scrollY, bottom: top - view.scrollY + height }),
              credited: frozen(credited),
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
