/**
 * The longest time, in ms, that nothing is observed for sight at a time
 * while transitions move boxes by a transform (ADR-0016): the guard. A
 * transition whose end never reaches the document, as when its element is
 * removed while it runs, would otherwise leave sight unobserved for the rest
 * of the page view, and transitions restarted again and again, as on an
 * element that follows the pointer, for as long as they go on. The
 * transitions of carousels, panels and hover effects mostly last well under
 * 1 s, so it seldom cuts one short, and text moved into sight or out of it
 * meanwhile is still noticed soon.
 */
export const pauseLimit = 2000

/** The properties whose transitions move a box by a transform. */
const transforms = /^(transform|translate|rotate|scale)$/

/**
 * The pause of the sight observer while transitions move boxes by a
 * transform (ADR-0016). While anything is observed for sight, Chromium runs
 * the main thread on every frame of such a transition, which it otherwise
 * runs on the compositor alone, so nothing is observed while one runs.
 */
export interface SightPause {
  /**
   * The transitions that move a box by a transform and run now, counted by
   * element. A count, not a set of properties, because a transition reversed
   * or restarted halfway is cancelled and runs again, and the new start may
   * come before or after the cancel.
   */
  readonly running: Map<EventTarget, number>
  /**
   * The ends still to come of transitions that the guard forgot, by element.
   * Each changes nothing, also when the transition was restarted and its
   * cancel comes after the new run. One that never comes, on an element
   * still in the document, makes the next end on that element change nothing
   * instead, so that its next transition holds the pause until the guard. A
   * weak map, so that it keeps no element removed while its transition ran.
   */
  readonly forgotten: WeakMap<EventTarget, number>
  /** Whether nothing is observed for sight now. */
  paused: boolean
  /**
   * When the latest pause began. It is kept after sight is observed again,
   * until the observer has reported, and is NaN once it has. So the guard
   * counts from the first start of a pause, also when transitions restart
   * before the observer has computed anything.
   */
  since: number
}

/**
 * The pause at the start of a page view: sight is observed, and no
 * transition is known to run.
 *
 * @returns A pause that pauses nothing.
 */
export function createSightPause(): SightPause {
  return { running: new Map(), forgotten: new WeakMap(), paused: false, since: Number.NaN }
}

/**
 * Notes a transition event. An end with no start, as of a transition that
 * began before the core started, is ignored, and so are other properties,
 * which the browser runs on the main thread anyway. The first such
 * transition to start pauses sight, unless the observer has not yet
 * reported since the latest pause: then its first report pauses it (see
 * `reported`), so that it observes for real between two pauses. The last
 * one to end pauses nothing more, and `resumeAt` is then at once.
 *
 * @param pause - The state, updated in place.
 * @param event - A `transitionrun`, `transitionend` or `transitioncancel`.
 * @param now - `performance.now()`.
 * @returns True if sight is to be paused now.
 */
export function transitioned(
  pause: SightPause,
  { type, target, propertyName }: Pick<TransitionEvent, 'type' | 'target' | 'propertyName'>,
  now: number,
): boolean {
  const { running, forgotten } = pause
  if (!target || !transforms.test(propertyName)) return false
  const owed = type === 'transitionrun' ? 0 : (forgotten.get(target) ?? 0)
  if (owed) {
    forgotten.set(target, owed - 1)
    return false
  }
  const count = (running.get(target) ?? 0) + (type === 'transitionrun' ? 1 : -1)
  if (count > 0) running.set(target, count)
  else running.delete(target)
  return pausedIfRunning(pause, now)
}

/**
 * Pauses sight if a transition runs, sight is observed and the observer has
 * reported since the latest pause.
 *
 * @param pause - The state, updated in place.
 * @param now - `performance.now()`, when the pause begins.
 * @returns True if sight is to be paused now.
 */
const pausedIfRunning = (pause: SightPause, now: number): boolean => {
  if (pause.paused || !pause.running.size || !Number.isNaN(pause.since)) return false
  pause.paused = true
  pause.since = now
  return true
}

/**
 * When sight is to be observed again: at once once no transition runs, and
 * at the guard's time, `pauseLimit` after the pause began, at the latest. The
 * timer observes, in a task of its own, so that a transition restarted,
 * whose cancel and new run the browser sends in the same frame, neither
 * observes nor disconnects.
 *
 * @param pause - The state.
 * @returns The time, at or before now when due at once, or Infinity while
 *   sight is observed.
 */
export function resumeAt(pause: SightPause): number {
  if (!pause.paused) return Number.POSITIVE_INFINITY
  return pause.running.size ? pause.since + pauseLimit : pause.since
}

/**
 * Sight is observed again: every transition is forgotten, so that the end of
 * one that still runs changes nothing. The pause's start is kept until the
 * observer reports.
 *
 * @param pause - The state, updated in place.
 */
export function resumed(pause: SightPause): void {
  const { running, forgotten } = pause
  for (const [target, count] of running) forgotten.set(target, (forgotten.get(target) ?? 0) + count)
  running.clear()
  pause.paused = false
}

/**
 * The observer has reported, so it has observed for real since the latest
 * pause. A transition that started meanwhile, before it had reported, pauses
 * it again, from now.
 *
 * @param pause - The state, updated in place.
 * @param now - `performance.now()`.
 * @returns True if sight is to be paused now.
 */
export function reported(pause: SightPause, now: number): boolean {
  // A report queued before the pause began does not end it.
  if (pause.paused) return false
  pause.since = Number.NaN
  return pausedIfRunning(pause, now)
}
