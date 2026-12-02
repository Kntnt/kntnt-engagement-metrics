import { Coverage } from './coverage.js'

/** A vertical range in document coordinates (pixels). */
interface Bounds {
  readonly top: number
  readonly bottom: number
}

/** The scanning part of the metrics. */
export interface ScanMetrics {
  /** Pixels of the content's extent that have been inside the viewport. */
  readonly scanningDepth: number
  /** Height of the content's extent (pixels). */
  readonly contentDepth: number
  /** `scanningDepth / contentDepth` (0–1). */
  readonly scanningRatio: number
}

/**
 * Tracks how much of the content has been inside the viewport.
 *
 * The content's extent runs from the top of the first tracked element to the
 * bottom of the last, in document coordinates. Element positions come from
 * `measure()` (a layout read, done at start and on load) and from observer
 * entries (no layout cost). The viewport is recorded at start and on every
 * scroll. `metrics()` only combines stored numbers, so a tick that calls it
 * reads nothing from the DOM.
 *
 * Internal to the measurer; not part of the public API.
 */
export class ContentScan {
  readonly #bounds: Map<Element, Bounds> = new Map()
  readonly #coverage = new Coverage()
  #extent: Bounds = { top: 0, bottom: 0 }

  /** Forget all positions and coverage, as before a new start. */
  reset(): void {
    this.#bounds.clear()
    this.#coverage.clear()
    this.#extent = { top: 0, bottom: 0 }
  }

  /**
   * Measure each element's position. An element without a size (hidden since
   * it was last measured) keeps its last known position.
   */
  measure(nodes: Iterable<Element>): void {
    const scrollY = window.scrollY
    for (const node of nodes) {
      if (!node.isConnected) continue
      const rect = node.getBoundingClientRect()
      if (rect.height <= 0) continue
      this.#bounds.set(node, { top: rect.top + scrollY, bottom: rect.bottom + scrollY })
    }
    this.#updateExtent()
  }

  /**
   * Update element positions from observer entries, which carry them at no
   * layout cost. Entries without a root or without a size are skipped.
   */
  update(entries: Iterable<IntersectionObserverEntry>): void {
    let changed = false
    for (const entry of entries) {
      const rect = entry.boundingClientRect
      if (!entry.rootBounds || rect.height <= 0 || !entry.target.isConnected) continue
      const top = rect.top + window.scrollY
      this.#bounds.set(entry.target, { top, bottom: top + rect.height })
      changed = true
    }
    if (changed) this.#updateExtent()
  }

  /** Record the part of the document that is inside the viewport now. */
  recordViewport(): void {
    const top = window.scrollY
    this.#coverage.add(top, top + window.innerHeight)
  }

  metrics(): ScanMetrics {
    const { top, bottom } = this.#extent
    const contentDepth = Math.max(0, bottom - top)
    if (contentDepth > 0) {
      const scanningDepth = this.#coverage.lengthWithin(top, bottom)
      return {
        scanningDepth,
        contentDepth,
        scanningRatio: Math.min(1, scanningDepth / contentDepth),
      }
    }
    // Content without height counts as scanned once its position has been in view
    const seen = this.#bounds.size > 0 && this.#coverage.includes(top)
    return { scanningDepth: 0, contentDepth: 0, scanningRatio: seen ? 1 : 0 }
  }

  #updateExtent(): void {
    let top = Number.POSITIVE_INFINITY
    let bottom = Number.NEGATIVE_INFINITY
    for (const bounds of this.#bounds.values()) {
      if (bounds.top < top) top = bounds.top
      if (bounds.bottom > bottom) bottom = bounds.bottom
    }
    if (top <= bottom) this.#extent = { top, bottom }
  }
}
