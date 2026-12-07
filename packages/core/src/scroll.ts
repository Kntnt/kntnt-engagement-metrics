import type { Config } from './types.js'

/**
 * Where the browser has no `scrollend` event (Safari before 26.2), a scroll
 * has ended after this many ms without a scroll event.
 */
export const scrollEndDelay = 150

/** The settings that decide whether scrolling is fast. */
export type ScrollSettings = Pick<Config, 'scrollSpeed' | 'scrollAverage' | 'scrollRelease'>

/** What the scroll handler remembers between scroll events. */
export interface Scroll {
  /** Time of the latest speed sample, in ms. NaN before the first scroll event. */
  sampleT: number
  /** `scrollY` at the latest speed sample. */
  sampleY: number
  /** Until when a fast scroll stops the clock, in ms. */
  fastScrollUntil: number
  /** Whether the browser lacks `scrollend`, so that a timer ends a scroll. */
  readonly fallback: boolean
  /**
   * When the timer ends the scroll under way: `scrollEndDelay` after its
   * latest event. Infinity when no scroll is under way or `scrollend` ends it.
   */
  ends: number
  /**
   * A scroll ended while a fast scroll stopped the clock, and the check for
   * covered text that it would have made waits for the release.
   */
  checkAtRelease: boolean
}

/**
 * The state before the first scroll event.
 *
 * @param fallback - The browser lacks `scrollend`.
 * @returns A state with no sample and no scroll under way.
 */
export function createScroll(fallback: boolean): Scroll {
  return {
    sampleT: Number.NaN,
    sampleY: 0,
    fastScrollUntil: 0,
    fallback,
    ends: Number.POSITIVE_INFINITY,
    checkAtRelease: false,
  }
}

/**
 * Takes one scroll event, as the 2018 code's `handleScroll` did. The speed is
 * averaged since the previous sample, at least `scrollAverage` ms back, so
 * that it is the average speed rather than the momentary one, and so that
 * the handler stays cheap.
 *
 * @param scroll - The state, updated in place.
 * @param now - `performance.now()`.
 * @param y - `scrollY`.
 * @param settings - The current config.
 * @returns True when the clock should settle.
 */
export function scrolled(
  scroll: Scroll,
  now: number,
  y: number,
  settings: ScrollSettings,
): boolean {
  const { sampleT, sampleY, fallback } = scroll
  // Where the browser lacks scrollend, the event that begins a scroll
  // settles, which sets the timer for the scroll's end.
  const begins = fallback && scroll.ends === Number.POSITIVE_INFINITY
  if (fallback) scroll.ends = now + scrollEndDelay
  if (now - sampleT < settings.scrollAverage) return begins
  scroll.sampleT = now
  scroll.sampleY = y
  // The very first event only takes a sample.
  if (Number.isNaN(sampleT)) return begins
  // Slow scrolling does not stop the clock, because many people read while
  // they scroll slowly, and it ignores involuntary micro-movements. Fast
  // scrolling stops it, and short pauses within a fast scroll, such as a
  // finger lifted to swipe again, do not start it before scrollRelease.
  if ((Math.abs(y - sampleY) / (now - sampleT)) * 1000 >= settings.scrollSpeed) {
    scroll.fastScrollUntil = now + settings.scrollRelease
  }
  // Settle at every sample: the clock ran until now if this one is fast,
  // and during a slow scroll the zone follows the page.
  return true
}

/**
 * Whether the timer ends the scroll under way by `now`, where the browser
 * lacks `scrollend`. A scroll ends once.
 *
 * @param scroll - The state, updated in place.
 * @param now - `performance.now()`.
 * @returns True if the scroll has ended now.
 */
export function scrollEnded(scroll: Scroll, now: number): boolean {
  if (now < scroll.ends) return false
  scroll.ends = Number.POSITIVE_INFINITY
  return true
}

/**
 * Whether the end of a scroll checks for covered text now, as the page has
 * stopped moving under whatever covers it (ADR-0003). While a fast scroll
 * stops the clock, it leaves the check for the release instead, which the
 * timer runs: no text is credited until then, and a script that scrolls step
 * by step ends a scroll at every step, each a check of its own. The clock
 * starts again with strips checked at the release.
 *
 * @param scroll - The state, updated in place.
 * @param now - `performance.now()`.
 * @returns True if the end checks now.
 */
export function scrollEndChecks(scroll: Scroll, now: number): boolean {
  if (now >= scroll.fastScrollUntil) return true
  scroll.checkAtRelease = true
  return false
}

/**
 * A check for covered text has run, which is also the one left for a fast
 * scroll's release, if one was: strips checked since the scroll ended are
 * what the clock starts again with.
 *
 * @param scroll - The state, updated in place.
 */
export function coverageChecked(scroll: Scroll): void {
  scroll.checkAtRelease = false
}

/**
 * When the check left for a fast scroll's release is due.
 *
 * @param scroll - The state.
 * @returns The release, or Infinity while no check waits for it.
 */
export const releaseCheckAt = (scroll: Scroll): number =>
  scroll.checkAtRelease ? scroll.fastScrollUntil : Number.POSITIVE_INFINITY
