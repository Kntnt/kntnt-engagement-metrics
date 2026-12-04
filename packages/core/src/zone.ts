import { type Interval, subtract } from './interval-set.js'

/**
 * A strip of the window, `[top, bottom]` in px from the window's top (window
 * coordinates): the reading zone, a strip of covered text, or the band that
 * the clips around an element leave rendered, which may be unbounded. It is not an
 * `Interval`, which holds shares of one element's height from 0 to 1, and it
 * never goes through the interval-set functions, which would clamp it to
 * 0–1: `uncovered()` turns strips into an element's shares first.
 */
export type Strip = [top: number, bottom: number]

/**
 * The reading zone (ADR-0002): the band of the window between its top and
 * bottom shares, in window coordinates, as `[top, bottom]`.
 *
 * It reaches the window's top edge when the page cannot scroll further up,
 * and its bottom edge when the page cannot scroll further down. Otherwise a
 * title at the very top, or the last lines at the very bottom, could never
 * enter the zone and be read.
 *
 * @param windowHeight - `innerHeight`.
 * @param shares - `config.readingZone`: the zone's top and bottom as shares of the window's height.
 * @param scrollY - The current scroll position.
 * @param maxScroll - The largest scroll position the page allows.
 * @returns The zone in window coordinates.
 */
export function readingZone(
  windowHeight: number,
  [top, bottom]: readonly [number, number],
  scrollY: number,
  maxScroll: number,
): Strip {
  return [
    scrollY <= 0 ? 0 : windowHeight * top,
    // Scroll positions can be fractional and stop just short of maxScroll.
    scrollY >= maxScroll - 1 ? windowHeight : windowHeight * bottom,
  ]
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
