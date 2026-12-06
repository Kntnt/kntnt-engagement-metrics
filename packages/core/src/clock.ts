import { add, type Interval, length, subtract } from './interval-set.js'
import type { Metrics, StoppedBy } from './types.js'
import { readingZone, type Strip, uncovered, type View, zoneIntervals } from './zone.js'

/** What the clock needs to know about one text element. */
export interface ClockText {
  /**
   * Rendered letters in the element (ADR-0004, ADR-0016), from the geometry
   * cache. Changed only by `setLetters()`.
   */
  letters: number
  /** All letters of the element, rendered or not. */
  readonly allLetters: number
  /**
   * Letters credited in parts that are not rendered now, more than the
   * element's rendered letters can hold. They wait to be shown again.
   */
  waiting: number
  /** Top in document coordinates, from the geometry cache. */
  top: number
  /** Height, from the geometry cache. */
  height: number
  /**
   * Credited shares of the element's height. Only ever grows, except when
   * `setLetters()` moves it to the top.
   */
  credited: Interval[]
  /** Shares in the zone and not yet credited, as of the latest settle. */
  available: Interval[]
}

/**
 * Everything a settle needs from outside the clock, read by the measurer:
 * the window's place on the page and the page's frame, and the rest below.
 */
export interface Moment extends Readonly<View> {
  /** `performance.now()`. */
  readonly now: number
  /** Letters per minute. */
  readonly readingSpeed: number
  /** The zone's top and bottom as shares of the window's height. */
  readonly readingZone: readonly [number, number]
  readonly visible: boolean
  /**
   * The window has focus, or the visitor has used the page since it lost
   * focus (ADR-0002). With `visible`, this makes the visitor present.
   */
  readonly present: boolean
  /** Until when a fast scroll stops the clock, in ms. */
  readonly fastScrollUntil: number
  /** Covered strips in window coordinates, from the latest covered-text check. */
  readonly covered: readonly Strip[]
}

/** The clock's state between events (ADR-0006). */
export interface Clock<T extends ClockText = ClockText> {
  /** The text, in document order, which is the order letters are credited in. */
  readonly texts: T[]
  /**
   * Rendered letters of the text, as of the latest settle: the reading
   * ratio's denominator (ADR-0016).
   */
  letters: number
  /**
   * Credited letters of the rendered text, as of the latest settle. Credit
   * waiting for its part to be shown again counts once it is.
   */
  credited: number
  /** Seconds the clock has run. */
  readingTime: number
  /** When the clock was last settled, in ms. */
  lastSettle: number
  /** Why the clock is stopped since the latest settle, or null while it runs. */
  stoppedBy: StoppedBy | null
  /** Until when a fast scroll stops the clock, as of the latest settle. */
  fastScrollUntil: number
  /** Letters available in the zone, as of the latest settle. */
  available: number
  /**
   * Covered text is all that stops the clock, as of the latest settle: the
   * page is visible, the visitor is present, no fast scroll is under way,
   * and the zone holds uncredited text, all of it covered (ADR-0003).
   */
  coveredOnly: boolean
  /** The zone in window coordinates, as of the latest settle. */
  zone: Strip
  /** The lowest point seen, `scrollY + innerHeight`, in document coordinates. */
  lowest: number
  scrollDepth: number
}

/**
 * Creates a stopped clock for the given text. The text may carry credit, as
 * text found again by `rescan()` does, which the first settle counts.
 *
 * @param texts - The text, in document order.
 * @param now - `performance.now()`.
 * @returns A clock that is stopped until the first settle.
 */
export function createClock<T extends ClockText>(texts: T[], now: number): Clock<T> {
  return {
    texts,
    letters: 0,
    credited: 0,
    readingTime: 0,
    lastSettle: now,
    stoppedBy: texts.length ? 'zone-empty' : 'no-text',
    fastScrollUntil: 0,
    available: 0,
    coveredOnly: false,
    zone: [0, 0],
    lowest: 0,
    scrollDepth: 0,
  }
}

/**
 * The letters an element has credited in its rendered text. Credit waiting
 * for a part to be shown again is in `waiting`, not here.
 *
 * @param text - The element.
 * @returns Credited letters, at most the element's rendered letters.
 */
export const creditedLetters = (text: ClockText): number => length(text.credited) * text.letters

/**
 * Sets the rendered letters of an element whose parts were shown or hidden
 * (ADR-0016), and keeps every letter it has credited. A part that opens
 * starts uncredited, and the credit is placed at the top of the element, in
 * the right amount if not always on the right lines. While the element has
 * fewer rendered letters than it has credited, it is credited in full, and
 * the rest waits until its part is shown again. So no letter is credited
 * twice.
 *
 * @param text - The element, updated in place.
 * @param letters - Its rendered letters now.
 */
export function setLetters(text: ClockText, letters: number): void {
  // The letters the element has credited, shown or waiting.
  const before = creditedLetters(text) + text.waiting
  // Text taken out of an element that rescan() finds again takes its credit
  // along, so that no element has more letters credited than it has.
  const credited = Math.min(before, text.allLetters)
  if (letters === text.letters && credited === before) return
  const shown = Math.min(credited, letters)
  text.letters = letters
  text.waiting = credited - shown
  // Through add(), which closes a hair that rounding leaves: 15 credited
  // letters of 22 come back as 14.999999999999998 when 15 are left. With no
  // letters the share is 0 / 0, NaN, which add() ignores: no credit.
  text.credited = add([], 0, shown / letters)
}

/**
 * Brings the clock up to `moment.now`. Every event handler calls it first, so
 * the state between events is exact without any loop (ADR-0006).
 *
 * The time since the previous settle is credited with the zone as it was then:
 * during a slow scroll the zone moves between settles, and the error is a
 * fraction of a second of credit placed a few pixels off. Then the zone, the
 * available text, the clock's running state and the scroll depth are
 * recomputed for `moment`.
 *
 * @param clock - The clock, updated in place.
 * @param moment - Everything the settle needs from outside the clock, as of now.
 */
export function settle(clock: Clock, moment: Moment): void {
  if (!clock.stoppedBy) {
    // Real elapsed time (ADR-0006). If the timer fired late, the budget is
    // larger than the text available, and only that text is credited: the
    // clock "ran" only as long as it had text.
    const budget = ((moment.now - clock.lastSettle) / 60_000) * moment.readingSpeed
    const credited = credit(clock.texts, budget)
    clock.readingTime += (credited / moment.readingSpeed) * 60
  }
  clock.lastSettle = moment.now
  refresh(clock, moment)
}

/**
 * Credits up to `budget` letters, top down: element by element in document
 * order, and within each element from the top of each available interval.
 * The uncredited rest of an element thus stays at its bottom, where it is
 * still in the zone after a short scroll.
 *
 * @returns The letters credited, at most `budget`.
 */
function credit(texts: ClockText[], budget: number): number {
  let left = budget
  for (const text of texts) {
    for (const [start, end] of text.available) {
      if (left <= 0) return budget
      const letters = (end - start) * text.letters
      const take = Math.min(left, letters)
      // Credit a whole interval to its exact end. A budget a float hair short
      // of the interval's letters still ends a hair short of it, and add()
      // closes that hair against the element's end or the credit below it.
      text.credited = add(text.credited, start, take < letters ? start + take / text.letters : end)
      left -= take
    }
  }
  return budget - left
}

/** Recomputes everything that depends on where the page is now. */
function refresh(clock: Clock, moment: Moment): void {
  const { scrollY, windowHeight } = moment
  clock.zone = readingZone(moment, moment.readingZone)
  clock.available = 0
  // Both sides of the reading ratio count the same text, as rendered now
  // (ADR-0016), so it never exceeds 1. Text hidden after it was credited
  // leaves both, and its credit, which waits, returns with it.
  clock.letters = 0
  clock.credited = 0
  // Whether the zone holds uncredited text, covered or not.
  let uncredited = false
  for (const text of clock.texts) {
    const { top, height } = text
    clock.letters += text.letters
    clock.credited += creditedLetters(text)
    // Most of a long page lies outside the zone, and most checks find
    // nothing covered, so the interval arithmetic is skipped where it would
    // only copy an empty or unchanged set.
    const zoned = zoneIntervals(top, height, scrollY, clock.zone)
    const open = zoned.length ? subtract(zoned, text.credited) : zoned
    uncredited ||= open.length > 0
    text.available =
      open.length && moment.covered.length
        ? uncovered(open, top, height, scrollY, moment.covered)
        : open
    clock.available += length(text.available) * text.letters
  }
  clock.fastScrollUntil = moment.fastScrollUntil
  clock.stoppedBy = reason(clock, moment)
  // The zone would hold uncredited text but for the covered strips. Only
  // then can an overlay that closes start the clock again.
  clock.coveredOnly = clock.stoppedBy === 'zone-empty' && uncredited
  clock.lowest = Math.max(clock.lowest, scrollY + windowHeight)
  clock.scrollDepth = depth(clock)
}

/**
 * Why the clock is stopped at `moment`, or null if it runs. The first reason
 * that holds is the one `inspect()` reports.
 */
function reason(clock: Clock, moment: Moment): StoppedBy | null {
  if (!clock.texts.length) return 'no-text'
  if (!moment.visible) return 'hidden'
  if (!moment.present) return 'absent'
  if (moment.now < moment.fastScrollUntil) return 'fast-scroll'
  return clock.available > 0 ? null : 'zone-empty'
}

/**
 * Rendered letters above the lowest point seen ÷ all rendered letters. It is
 * measured from the text, so a long header or footer does not affect it.
 */
function depth({ texts, lowest }: Clock): number {
  let above = 0
  let all = 0
  for (const { top, height, letters } of texts) {
    // Text that is not rendered, such as a closed accordion, is cached with
    // height 0 and has no position to be above or below the lowest point.
    // It is left out until it is rendered; until then, counted as seen, it
    // would put scroll depth near 1 on a page that hides much of its text.
    if (!height) continue
    all += letters
    // Letters are spread evenly over the element's height.
    above += Math.min(Math.max((lowest - top) / height, 0), 1) * letters
  }
  return all ? above / all : 0
}

/**
 * The time from the latest settle to the clock's next event. While the clock
 * runs, that is the earliest of the moment the zone's available text runs
 * out, an event that comes after `running` ms of running clock, such as a
 * milestone, and the next covered-text check. While a fast scroll stops the
 * clock, it is the end of the fast scroll. While covered text is all that
 * stops it, it is the next covered-text check, which is what notices a
 * pop-up or a consent dialog closing without a scroll.
 *
 * @param clock - The clock, as of its latest settle.
 * @param readingSpeed - Letters per minute.
 * @param running - Milliseconds of running clock until another event.
 * @param untilCheck - Milliseconds until the next covered-text check is due.
 * @returns Milliseconds, or Infinity while nothing but an event from the
 * page can start the clock.
 */
export function nextEvent(
  clock: Clock,
  readingSpeed: number,
  running = Infinity,
  untilCheck = Infinity,
): number {
  const { stoppedBy } = clock
  if (stoppedBy === 'fast-scroll') return clock.fastScrollUntil - clock.lastSettle
  if (clock.coveredOnly) return untilCheck
  return stoppedBy
    ? Number.POSITIVE_INFINITY
    : Math.min((clock.available / readingSpeed) * 60_000, running, untilCheck)
}

/**
 * The metrics as of the latest settle, frozen, because they are handed to
 * the page as they are: by `getMetrics()`, `inspect()` and in every report.
 *
 * @param clock - The clock, as of its latest settle.
 * @returns Reading time, reading ratio and scroll depth.
 */
export function metrics(clock: Clock): Metrics {
  return Object.freeze({
    readingTime: clock.readingTime,
    readingRatio: clock.letters ? clock.credited / clock.letters : 0,
    scrollDepth: clock.scrollDepth,
  })
}
