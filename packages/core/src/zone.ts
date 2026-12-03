import { type Interval, subtract } from './interval-set.js'

/**
 * The reading zone (ADR-0002): the middle share of the window, in window
 * coordinates, as `[top, bottom]`.
 *
 * It reaches the window's top edge when the page cannot scroll further up,
 * and its bottom edge when the page cannot scroll further down. Otherwise a
 * title at the very top, or the last lines at the very bottom, could never
 * enter the zone and be read.
 *
 * @param windowHeight - `innerHeight`.
 * @param share - `config.readingZone`.
 * @param scrollY - The current scroll position.
 * @param maxScroll - The largest scroll position the page allows.
 */
export function readingZone(
  windowHeight: number,
  share: number,
  scrollY: number,
  maxScroll: number,
): Interval {
  const margin = (windowHeight * (1 - share)) / 2
  return [
    scrollY <= 0 ? 0 : margin,
    // Scroll positions can be fractional and stop just short of maxScroll.
    scrollY >= maxScroll - 1 ? windowHeight : windowHeight - margin,
  ]
}

/**
 * The visible part of an element inside the zone, as shares of its height:
 * its span cut to the zone, minus the covered strips (ADR-0003).
 *
 * Positions are cached in document coordinates, and the zone and the covered
 * strips are in window coordinates, so the element's span is moved by
 * `scrollY` before cutting.
 *
 * @param top - The element's top in document coordinates.
 * @param height - The element's height. At 0 it is never in the zone.
 * @param covered - Covered strips in window coordinates.
 */
export function zoneIntervals(
  top: number,
  height: number,
  scrollY: number,
  [zoneTop, zoneBottom]: Interval,
  covered: readonly Interval[] = [],
): Interval[] {
  const spanTop = top - scrollY
  const share = (y: number) => (y - spanTop) / height
  const start = share(Math.max(spanTop, zoneTop))
  const end = share(Math.min(spanTop + height, zoneBottom))
  // Also false for height 0, where both shares are NaN or infinite.
  if (!(start < end && height > 0)) return []
  return subtract(
    [[start, end]],
    covered.map(([s, e]) => [share(s), share(e)]),
  )
}
