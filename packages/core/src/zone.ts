import { type Interval, subtract } from './interval-set.js'

/**
 * A strip of the window along one axis, `[start, end]` in px (window
 * coordinates). From top to bottom it is `[top, bottom]`, from the window's
 * top: the reading zone, a strip of covered text, or what the clips around
 * an element leave rendered, which may be unbounded. Sideways it is
 * `[left, right]`, from the window's left edge: what the clips around an
 * element leave, or the part of a box that shows. It is not an `Interval`,
 * which holds shares of one element's height from 0 to 1, and it never goes
 * through the interval-set functions, which would clamp it to 0–1:
 * `uncovered()` turns strips into an element's shares first.
 */
export type Strip = [start: number, end: number]

/**
 * The part of the window that two strips along the same axis both hold.
 *
 * @param a - A strip.
 * @param b - Another strip.
 * @returns Their common part, which holds nothing if its start is not
 *   before its end.
 */
export const intersect = (a: Strip, b: Strip): Strip => [Math.max(a[0], b[0]), Math.min(a[1], b[1])]

/**
 * The page's frame (ADR-0016), where it has one: the part of the window in
 * which it shows its content, from `top` to `bottom`. A fixed frame keeps
 * its place in the window as the page scrolls, so its box is in window
 * coordinates. Any other frame moves with the page, like its text, so its
 * box is in document coordinates, as the text's positions are.
 */
export interface Frame {
  readonly top: number
  readonly bottom: number
  readonly fixed: boolean
  /**
   * The top of its scrollable content, where it shows when the frame is
   * scrolled to its top, in document coordinates. The frame can never scroll
   * to text above it (ADR-0016).
   */
  readonly contentTop: number
}

/** The window's place on the page, as of the latest measurement or scroll. */
export interface View {
  /** The current scroll position. */
  scrollY: number
  /** `innerHeight`. */
  windowHeight: number
  /** The largest scroll position the page allows. */
  maxScroll: number
  /** The page's frame, if it has one. */
  frame?: Frame | undefined
}

/**
 * The page's frame's box in window coordinates, where the page has a frame.
 *
 * @param view - The window's place on the page, and the page's frame.
 * @returns `[top, bottom]`, or nothing if the page has no frame.
 */
export function frameInWindow({ frame, scrollY }: View): Strip | undefined {
  if (!frame) return
  // A frame that is not fixed moves with the page.
  const shift = frame.fixed ? 0 : scrollY
  return [frame.top - shift, frame.bottom - shift]
}

/**
 * The reading zone (ADR-0002): the band of the window between its top and
 * bottom shares, in window coordinates, as `[top, bottom]`.
 *
 * It reaches the window's top edge when the page cannot scroll further up,
 * and its bottom edge when the page cannot scroll further down. Otherwise a
 * title at the very top, or the last lines at the very bottom, could never
 * enter the zone and be read.
 *
 * Where the page has a frame, the zone then ends at the frame's edges
 * (ADR-0016). The frame clips nothing, so the boxes of its text run on past
 * it, under a header or a bottom bar outside it, where the text cannot be
 * seen. Cut to the frame, the zone holds none of that text, which is thus
 * neither credited nor checked for covering.
 *
 * @param view - The window's place on the page, and the page's frame.
 * @param shares - `config.readingZone`: the zone's top and bottom as shares of the window's height.
 * @returns The zone in window coordinates. Where the frame is out of the
 *   window, it holds nothing, with its bottom at its top.
 */
export function readingZone(view: View, [top, bottom]: readonly [number, number]): Strip {
  const { windowHeight, scrollY, maxScroll } = view
  const [from, to] = frameInWindow(view) ?? [-Infinity, Infinity]
  const start = Math.max(from, scrollY <= 0 ? 0 : windowHeight * top)
  // Scroll positions can be fractional and stop just short of maxScroll.
  const end = Math.min(to, scrollY >= maxScroll - 1 ? windowHeight : windowHeight * bottom)
  return [start, Math.max(start, end)]
}

/**
 * The part of an element inside the zone, as shares of its height.
 *
 * Positions are cached in document coordinates, and the zone is in window
 * coordinates, so the element's span is moved by `scrollY` before cutting.
 *
 * @param top - The element's top in document coordinates.
 * @param height - The element's height. At 0 it is never in the zone.
 * @param scrollY - The current scroll position.
 * @param zone - The reading zone in window coordinates.
 * @returns No interval, or one.
 */
export function zoneIntervals(
  top: number,
  height: number,
  scrollY: number,
  [zoneTop, zoneBottom]: Strip,
): Interval[] {
  const spanTop = top - scrollY
  const start = (Math.max(spanTop, zoneTop) - spanTop) / height
  const end = (Math.min(spanTop + height, zoneBottom) - spanTop) / height
  // Also false for height 0, where both shares are NaN or infinite.
  return start < end && height > 0 ? [[start, end]] : []
}

/**
 * The part of `intervals` that no covered strip is over (ADR-0003), as
 * shares of the element's height. The strips are in window coordinates, so
 * the element's span is moved by `scrollY` before they are cut out.
 *
 * @param intervals - Shares of the element's height, such as its zone intervals.
 * @param top - The element's top in document coordinates.
 * @param height - The element's height.
 * @param scrollY - The current scroll position.
 * @param covered - Covered strips in window coordinates.
 * @returns A new set, without the covered shares.
 */
export function uncovered(
  intervals: readonly Interval[],
  top: number,
  height: number,
  scrollY: number,
  covered: readonly Strip[],
): Interval[] {
  const spanTop = top - scrollY
  return subtract(
    intervals,
    covered.map(([s, e]) => [(s - spanTop) / height, (e - spanTop) / height]),
  )
}
