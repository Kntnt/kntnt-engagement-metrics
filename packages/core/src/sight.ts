import { intersect, type Strip, type View } from './zone.js'

/**
 * A box in window coordinates, as `getBoundingClientRect()` gives it: only
 * what the rule on sight reads.
 */
interface Box {
  readonly left: number
  readonly right: number
  readonly width: number
  readonly bottom: number
}

/**
 * Whether a box is in sight (ADR-0016), as the geometry batch finds it at
 * each measurement. Text that comes into sight or leaves it without any
 * change in size, as a slide or a panel moved by a transform does, is
 * noticed only at the next measurement (#44).
 *
 * A box is out of sight sideways when no more than half of its width lies
 * inside the window and inside every box around it that clips it sideways,
 * as do the slides of a carousel that are not shown, a panel that waits
 * beside the window, and text moved off the window for screen readers. More
 * than half counts a slide in full or not at all, for the letters of text
 * that wraps, as a slide's do, are spread over its height only. A box wider
 * than the space it is shown in, the window or a narrower box around it
 * that clips it sideways, is in sight when it fills more than half of that
 * space, so a paragraph wider than the window counts. A box with no width
 * has nothing to cut. A box entirely above the top of the page, or of the
 * page's frame's content, is out of sight too, for it can never be scrolled
 * to.
 *
 * @param box - The box, in window coordinates.
 * @param clip - `[left, right]` that the boxes around it that clip it
 *   sideways leave, unbounded where none does.
 * @param width - The window's width.
 * @param top - The top of the page, in window coordinates.
 * @returns Whether the box is in sight.
 */
export function inSight(box: Box, clip: Strip, width: number, top: number): boolean {
  const [from, to] = intersect(clip, [0, width])
  const visible = Math.min(box.right, to) - Math.max(box.left, from)
  const size = Math.min(width, clip[1] - clip[0])
  return box.bottom > top && (!box.width || visible > Math.min(box.width, size) / 2)
}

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
