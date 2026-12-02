/**
 * A union of vertical pixel ranges in document coordinates, such as the parts
 * of the page that have been inside the viewport. Overlapping and touching
 * ranges are merged, so the list stays short.
 *
 * Internal to the measurer; not part of the public API.
 */
export class Coverage {
  #spans: [number, number][] = []

  /** Add the range from `start` to `end`. Empty or non-finite ranges are ignored. */
  add(start: number, end: number): void {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return

    let low = start
    let high = end
    const kept: [number, number][] = []
    for (const span of this.#spans) {
      if (span[1] < low || span[0] > high) {
        kept.push(span)
      } else {
        low = Math.min(low, span[0])
        high = Math.max(high, span[1])
      }
    }
    kept.push([low, high])
    kept.sort((a, b) => a[0] - b[0])
    this.#spans = kept
  }

  /** The covered length between `low` and `high`. */
  lengthWithin(low: number, high: number): number {
    let total = 0
    for (const [start, end] of this.#spans) {
      total += Math.max(0, Math.min(end, high) - Math.max(start, low))
    }
    return total
  }

  /** True if the position `y` is covered. */
  includes(y: number): boolean {
    return this.#spans.some(([start, end]) => start <= y && y <= end)
  }

  clear(): void {
    this.#spans = []
  }
}
