/**
 * The longest time, in ms, that nothing is observed for sight while
 * transitions move boxes by a transform (ADR-0016): the guard. A transition
 * whose end never reaches the document, as when its element is removed while
 * it runs, would otherwise leave sight unobserved for the rest of the page
 * view. The transitions of carousels, panels and hover effects mostly last
 * well under 1 s, so it seldom cuts one short, and text moved into sight or
 * out of it meanwhile is still noticed soon.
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
   * halfway is cancelled and runs again, and the new start may come before
   * or after the cancel.
   */
  readonly running: Map<EventTarget, number>
  /**
   * When sight is observed again at the latest, the guard's time, while it
   * is paused. Infinity while it is observed.
   */
  resumeAt: number
}

/**
 * The pause at the start of a page view: sight is observed, and no
 * transition is known to run.
 *
 * @returns A pause that pauses nothing.
 */
export function createSightPause(): SightPause {
  return { running: new Map(), resumeAt: Number.POSITIVE_INFINITY }
}

/**
 * Notes a transition event. An end with no start, as of a transition that
 * began before the core started, is ignored, and so are other properties,
 * which the browser runs on the main thread anyway. The first such
 * transition to start sets the guard's time.
 *
 * @param pause - The state, updated in place.
 * @param event - A `transitionrun`, `transitionend` or `transitioncancel`.
 * @param now - `performance.now()`.
 * @returns True if the first such transition has started, or the last one
 *   ended.
 */
export function transitioned(
  pause: SightPause,
  { type, target, propertyName }: Pick<TransitionEvent, 'type' | 'target' | 'propertyName'>,
  now: number,
): boolean {
  const { running } = pause
  if (!target || !transforms.test(propertyName)) return false
  const before = running.size
  const count = (running.get(target) ?? 0) + (type === 'transitionrun' ? 1 : -1)
  if (count > 0) running.set(target, count)
  else running.delete(target)
  if (!before && running.size) pause.resumeAt = now + pauseLimit
  return !before !== !running.size
}

/**
 * Sight is observed again, when the last transition has ended or at the
 * guard's time: every transition is forgotten, so that the end of one that
 * still runs changes nothing.
 *
 * @param pause - The state, updated in place.
 */
export function resumed(pause: SightPause): void {
  pause.running.clear()
  pause.resumeAt = Number.POSITIVE_INFINITY
}
