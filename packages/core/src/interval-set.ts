/**
 * Sets of disjoint `[start, end]` shares of an element's height, from 0 (top)
 * to 1 (bottom), sorted by start. They hold what part of an element is in the
 * reading zone, what part is credited, and what part is still available.
 * Strips of the window in px, such as the zone itself, are `Strip`s
 * (`zone.ts`), and never go through these functions: `add()` clamps to 0–1.
 *
 * The functions never change the sets they are given, so a set computed at
 * one settle can safely be kept until the next.
 */
export type Interval = [start: number, end: number]

/**
 * Shares computed from positions at different scroll offsets, or from a time
 * budget, differ in their last bits. A piece shorter than this is rounding
 * noise, not text. `subtract()` drops it, so that it cannot keep the clock
 * running or set a timer for it, and `add()` closes it, so that it cannot
 * stay uncredited for good.
 */
const sliver = 1e-9

/**
 * Adds `[start, end]` to a set, clamped to 0–1 and merged with any interval
 * it overlaps or touches. It closes whatever `subtract()` would drop as a
 * sliver: an interval that starts within a sliver of 0 starts at 0, one that
 * ends within a sliver of 1 ends at 1, and intervals with at most a sliver
 * between them merge. A credit that rounding leaves a hair short of an
 * element's end, or of the credit beside it, would otherwise leave a hair
 * that is never available, and the element could never be credited in full.
 *
 * @param set - The set to add to. It is not changed.
 * @param start - The share where the interval starts.
 * @param end - The share where it ends.
 * @returns A new set. A degenerate or NaN interval leaves it as it was.
 */
export function add(set: readonly Interval[], start: number, end: number): Interval[] {
  let s = Math.max(0, start)
  let e = Math.min(1, end)
  // Also false for NaN, so a NaN interval is ignored. Checked before the
  // edges are closed, which would widen a degenerate interval beside one.
  if (!(s < e)) return [...set]
  if (s < sliver) s = 0
  if (e > 1 - sliver) e = 1
  const out: Interval[] = []
  for (const [a, b] of set) {
    if (s - b > sliver || a - e > sliver) out.push([a, b])
    else {
      s = Math.min(s, a)
      e = Math.max(e, b)
    }
  }
  out.push([s, e])
  return out.sort((x, y) => x[0] - y[0])
}

/**
 * Removes every interval in `remove` from the intervals in `from`.
 *
 * @param from - The set to remove from. It is not changed.
 * @param remove - The intervals to remove.
 * @returns A new set, without slivers left by rounding.
 */
export function subtract(from: readonly Interval[], remove: readonly Interval[]): Interval[] {
  let out = [...from]
  for (const [rs, re] of remove) out = out.flatMap(([s, e]) => cut(s, e, rs, re))
  return out.filter(([s, e]) => e - s > sliver)
}

/** `[s, e]` minus `[rs, re]`: nothing, one piece or two. */
function cut(s: number, e: number, rs: number, re: number): Interval[] {
  if (re <= s || rs >= e) return [[s, e]]
  const pieces: Interval[] = []
  if (rs > s) pieces.push([s, rs])
  if (re < e) pieces.push([re, e])
  return pieces
}

/**
 * The total length of a set's intervals.
 *
 * @param set - A set of shares of an element's height.
 * @returns The share of the element's height that the set covers.
 */
export function length(set: readonly Interval[]): number {
  let total = 0
  for (const [s, e] of set) total += e - s
  return total
}
