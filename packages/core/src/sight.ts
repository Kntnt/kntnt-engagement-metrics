import { intersect, type Strip, type View } from './zone.js'

/**
 * Whether a text element or a part was in sight sideways at the latest
 * measurement (ADR-0016), and the space it was shown in. The geometry batch
 * notes it for every box it looks at, and the intersection observer's
 * reports are compared with it.
 */
export interface Sight {
  /**
   * The part of the window, `[left, right]` in window coordinates, that the
   * boxes around the box that clip it sideways leave.
   */
  readonly space: Strip
  /**
   * The width of the space the box is shown in: the window's, or that of a
   * narrower box around it that clips it sideways.
   */
  readonly size: number
  /** Whether the box was in sight. */
  readonly shows: boolean
}

/**
 * A box in window coordinates, as `getBoundingClientRect()` and the
 * observer give it: only what the rule on sight reads.
 */
interface Box {
  readonly left: number
  readonly right: number
  readonly width: number
  readonly bottom: number
}

/**
 * How much of a box's width lies inside a space.
 *
 * @param box - The box, in window coordinates.
 * @param space - `[left, right]`, in window coordinates.
 * @returns The width inside, at most 0 if none is.
 */
export const overlap = (box: Box, [from, to]: Strip): number =>
  Math.min(box.right, to) - Math.max(box.left, from)

/**
 * Whether a box is in sight, and the space it is shown in, as the geometry
 * batch notes it for the intersection observer (ADR-0016). Its space is the
 * window cut to the boxes around it that clip it sideways.
 *
 * @param box - The box, in window coordinates.
 * @param clip - `[left, right]` that the boxes around it that clip it
 *   sideways leave, unbounded where none does.
 * @param width - The window's width.
 * @param top - The top of the page, in window coordinates.
 * @returns The box's sight.
 */
export function sightOf(box: Box, clip: Strip, width: number, top: number): Sight {
  const space = intersect(clip, [0, width])
  const size = Math.min(width, clip[1] - clip[0])
  return { space, size, shows: inSight(box, overlap(box, space), size, top) }
}

/**
 * Whether a box is in sight (ADR-0016). It is out of sight sideways when no
 * more than half of its width lies inside the window and inside every box
 * around it that clips it sideways, as do the slides of a carousel that are
 * not shown, a panel that waits beside the window, and text moved off the
 * window for screen readers. More than half counts a slide in full or not
 * at all, for the letters of text that wraps, as a slide's do, are spread
 * over its height only. A box wider than the space it is shown in is in
 * sight when it fills more than half of that space, so a paragraph wider
 * than the window counts. A box with no width has nothing to cut. A box
 * entirely above the top of the page, or of the page's frame's content, is
 * out of sight too, for it can never be scrolled to.
 *
 * @param box - The box, in window coordinates.
 * @param visible - How much of its width lies inside the window and the
 *   boxes around it that clip it sideways.
 * @param size - The width of the space it is shown in.
 * @param top - The top of the page, in window coordinates.
 * @returns Whether the box is in sight.
 */
export const inSight = (box: Box, visible: number, size: number, top: number): boolean =>
  box.bottom > top && (!box.width || visible > Math.min(box.width, size) / 2)

/**
 * The top of the page, in window coordinates, above which text can never be
 * scrolled to (ADR-0016). Where the page has a frame, it is the top of the
 * frame's content: text scrolled up in the frame lies above the top of the
 * document, but the frame can scroll back to it, while it can never scroll
 * to text above its content.
 *
 * @param view - The window's place on the page, and the page's frame.
 * @returns The top of the document, or of the frame's content, as the
 *   window is scrolled now.
 */
export const pageTop = ({ scrollY, frame }: Pick<View, 'scrollY' | 'frame'>): number =>
  (frame?.contentTop ?? 0) - scrollY

/**
 * Whether an intersection observer's report disagrees with the latest
 * measurement, so that the geometry must be measured again (ADR-0016). Most
 * reports come from boxes that kept their place sideways, such as text that
 * scrolls across the edges of a box that scrolls on its own, or of the
 * page's frame, which clips what the observer sees. They must not lead to a
 * measurement, so scrolling inside such a box is not followed. Only the
 * entry's own rects are read, never layout.
 *
 * Where some of the box shows from top to bottom, the observer's clips are
 * up to date, and the width of its intersection is what shows sideways.
 * Where none does, because a box around it, such as a fold or the page's
 * frame, clips it away from top to bottom, or because it lies beside the
 * window or its clip, the box is compared with the space it was last
 * measured in. A box that only touches an edge has an intersection of no
 * width, which shows nothing, as other browsers may call it intersecting.
 *
 * @param entry - The observer's report.
 * @param sight - The box as the latest measurement found it, if it looked.
 * @param view - The window's place on the page, and the page's frame.
 * @returns True if the box has come into sight or left it since.
 */
export function sightChanged(
  { boundingClientRect: box, intersectionRect: seen }: IntersectionObserverEntry,
  sight: Sight | undefined,
  view: View,
): boolean {
  // A box the latest measurement did not look at, such as text not
  // rendered, or a box with no size, tells nothing. Text that opens or
  // closes changes size, which the size observer sees.
  if (!sight || !box.width || !box.height) return false
  const visible = seen.height ? seen.width : overlap(box, sight.space)
  return inSight(box, visible, sight.size, pageTop(view)) !== sight.shows
}

/** The properties whose transitions move a box by a transform. */
const transforms = /^(transform|translate|rotate|scale)$/

/**
 * Notes a transition event in `running`: the transitions that move a box by
 * a transform and run now, counted by element (ADR-0016). While any runs,
 * nothing is observed for sight, because Chromium runs the main thread on
 * every frame of such a transition while anything is observed. A count, not
 * a set of properties, because a transition reversed halfway is cancelled
 * and runs again, and the new start may come before or after the cancel.
 * An end with no start, as of a transition that began before the core
 * started, is ignored, and so are other properties, which the browser runs
 * on the main thread anyway.
 *
 * @param running - The counts by element, updated in place.
 * @param event - A `transitionrun`, `transitionend` or `transitioncancel`.
 * @returns True if the first such transition has started, or the last one
 *   ended.
 */
export function slides(
  running: Map<EventTarget, number>,
  { type, target, propertyName }: Pick<TransitionEvent, 'type' | 'target' | 'propertyName'>,
): boolean {
  if (!target || !transforms.test(propertyName)) return false
  const before = running.size
  const count = (running.get(target) ?? 0) + (type === 'transitionrun' ? 1 : -1)
  if (count > 0) running.set(target, count)
  else running.delete(target)
  return !before !== !running.size
}
