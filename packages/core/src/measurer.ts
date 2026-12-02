import { Coverage } from './coverage.js'
import { TrackedElement } from './element.js'
import type { EngagementMetrics, MeasurerConfig, MetricsListener } from './types.js'

const DEFAULTS: MeasurerConfig = {
  selector: 'p',
  exclude: '',
  readingSpeed: 1380,
  tickInterval: 200,
  observerThresholds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0],
  scrollSpeedThreshold: 200,
  scrollCooldown: 50,
}

const isPositiveFinite = (v: unknown): v is number => Number.isFinite(v) && (v as number) > 0
const isNonNegativeFinite = (v: unknown): v is number => Number.isFinite(v) && (v as number) >= 0
const isRatio = (v: unknown): boolean =>
  Number.isFinite(v) && (v as number) >= 0 && (v as number) <= 1

/** The rule each configuration field must satisfy. The setters use the same rules. */
const RULES: { readonly [K in keyof MeasurerConfig]: (value: unknown) => boolean } = {
  selector: (v) => typeof v === 'string',
  exclude: (v) => typeof v === 'string',
  readingSpeed: isPositiveFinite,
  tickInterval: isPositiveFinite,
  observerThresholds: (v) => Array.isArray(v) && v.length > 0 && v.every(isRatio),
  scrollSpeedThreshold: isPositiveFinite,
  scrollCooldown: isNonNegativeFinite,
}

/**
 * Merge a user configuration with the defaults. A field that is missing or
 * `undefined` gets its default silently; an invalid field gets its default
 * with one warning. Configuration often comes from CMS settings, so this
 * never throws.
 */
function resolveConfig(config: Partial<MeasurerConfig> | null | undefined): MeasurerConfig {
  const given = (config ?? {}) as Record<string, unknown>
  const resolved: Record<string, unknown> = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS) as (keyof MeasurerConfig)[]) {
    const value = given[key]
    if (value === undefined) continue
    if (RULES[key](value)) {
      resolved[key] = value
    } else {
      console.warn(
        `[kntnt-engagement-metrics] Invalid ${key}:`,
        value,
        '— using the default:',
        DEFAULTS[key],
      )
    }
  }
  return resolved as unknown as MeasurerConfig
}

/**
 * Central orchestrator for engagement measurement.
 *
 * Discovers content elements in the DOM, tracks their visibility via
 * IntersectionObserver, and runs a measurement tick loop that estimates
 * reading progress. Notifies registered listeners on each tick.
 *
 * The loop is a `setTimeout` chain at `tickInterval`. It runs only while the
 * page is visible, and each tick credits the real time since the previous
 * one, capped at two tick intervals, because timers drift and are throttled.
 *
 * Scanning is the share of the tracked content's vertical extent (from the top
 * of the first tracked element to the bottom of the last) that has been inside
 * the viewport. Element positions are measured once at start and when the page
 * finishes loading, and updated from observer entries; the viewport is recorded
 * at start and on every scroll event. A tick reads nothing from the DOM.
 */
export class Measurer {
  #config: MeasurerConfig
  readonly #listeners: Set<MetricsListener> = new Set()
  #elements: TrackedElement[] = []
  #elementMap: Map<Element, TrackedElement> = new Map()

  #observer: IntersectionObserver | null = null
  #tickTimeoutId: ReturnType<typeof setTimeout> | null = null
  #lastTickTime = 0
  #isScrolling = false
  #isPageVisible = true
  #isActive = false
  #scrollTimeoutId: ReturnType<typeof setTimeout> | null = null
  #lastScrollY = 0
  #lastScrollTime = 0

  /** Document-coordinate position of each tracked element. */
  readonly #bounds: Map<Element, { top: number; bottom: number }> = new Map()
  /** The tracked content's vertical extent, in document coordinates. */
  #extentTop = 0
  #extentBottom = 0
  /** The parts of the document that have been inside the viewport. */
  readonly #coverage = new Coverage()

  constructor(config: Partial<MeasurerConfig> = {}) {
    this.#config = resolveConfig(config)
  }

  /** True if measurement is currently running. */
  get isActive(): boolean {
    return this.#isActive
  }

  /** Register a metrics listener. */
  addListener(listener: MetricsListener): void {
    this.#listeners.add(listener)
  }

  /** Remove a previously registered listener. */
  removeListener(listener: MetricsListener): void {
    this.#listeners.delete(listener)
  }

  /** Start measuring. Call after the DOM is ready. */
  start(): void {
    if (this.#isActive) return

    // Clear state from any previous run (length = 0 preserves the array reference
    // so that code holding a reference from getElements() stays valid)
    this.#elements.length = 0
    this.#elementMap.clear()
    this.#bounds.clear()
    this.#coverage.clear()
    this.#extentTop = 0
    this.#extentBottom = 0

    // Discover content elements (wrapped in try-catch for invalid selectors)
    const nodes = this.#discoverNodes()
    if (!nodes) return

    for (const node of nodes) {
      const tracked = new TrackedElement(node, this.#config.readingSpeed)
      this.#elements.push(tracked)
      this.#elementMap.set(node, tracked)
    }

    if (this.#elements.length === 0) {
      console.warn(
        '[kntnt-engagement-metrics] No content elements found for selector:',
        this.#config.selector,
      )
      return
    }

    // Measure where the content is and what the visitor sees now. These are
    // the only layout reads outside observer and scroll callbacks.
    this.#measureBounds()
    this.#recordViewport()
    if (document.readyState !== 'complete') {
      // Images and fonts that load later move the content: measure again then
      window.addEventListener('load', this.#handleLoad, { once: true })
    }

    // Set up IntersectionObserver
    this.#observer = new IntersectionObserver((entries) => this.#handleIntersection(entries), {
      threshold: this.#config.observerThresholds,
    })
    for (const element of this.#elements) {
      this.#observer.observe(element.node)
    }

    // Set up scroll listener
    window.addEventListener('scroll', this.#handleScroll, { passive: true })

    // Set up page visibility listener
    document.addEventListener('visibilitychange', this.#handleVisibilityChange)

    // Start the tick loop, unless the page starts out hidden (a background tab)
    this.#isActive = true
    this.#isPageVisible = document.visibilityState === 'visible'
    if (this.#isPageVisible) this.#scheduleFirstTick()
  }

  /** Stop measuring and clean up all observers and listeners. */
  stop(): void {
    if (!this.#isActive) return
    this.#isActive = false

    this.#cancelTick()

    this.#observer?.disconnect()
    this.#observer = null

    window.removeEventListener('scroll', this.#handleScroll)
    window.removeEventListener('load', this.#handleLoad)
    document.removeEventListener('visibilitychange', this.#handleVisibilityChange)

    if (this.#scrollTimeoutId !== null) {
      clearTimeout(this.#scrollTimeoutId)
      this.#scrollTimeoutId = null
    }
  }

  /** Get the current metrics snapshot. */
  getMetrics(): EngagementMetrics {
    return this.#computeMetrics()
  }

  /** Expose tracked elements for visualization or diagnostic purposes. */
  getElements(): ReadonlyArray<TrackedElement> {
    return this.#elements
  }

  /**
   * Change the reading speed and recalibrate all element timers.
   * Preserves each element's current reading progress.
   *
   * @param charsPerMinute - New reading speed in characters per minute. Must be a positive number.
   */
  setReadingSpeed(charsPerMinute: number): void {
    if (!RULES.readingSpeed(charsPerMinute)) {
      console.warn('[kntnt-engagement-metrics] Invalid reading speed:', charsPerMinute)
      return
    }

    for (const element of this.#elements) {
      const newDuration = element.charCount > 0 ? (element.charCount / charsPerMinute) * 60 : 0
      element.timer.recalibrate(newDuration)
    }
  }

  /**
   * Change the scroll cooldown duration at runtime.
   *
   * @param ms - Cooldown in milliseconds. Must be a non-negative finite number.
   */
  setScrollCooldown(ms: number): void {
    if (!RULES.scrollCooldown(ms)) {
      console.warn('[kntnt-engagement-metrics] Invalid scroll cooldown:', ms)
      return
    }
    this.#config = { ...this.#config, scrollCooldown: ms }
  }

  /**
   * Change the scroll speed threshold at runtime.
   *
   * @param pxPerSec - Minimum scroll speed in pixels per second. Must be a positive finite number.
   */
  setScrollSpeedThreshold(pxPerSec: number): void {
    if (!RULES.scrollSpeedThreshold(pxPerSec)) {
      console.warn('[kntnt-engagement-metrics] Invalid scroll speed threshold:', pxPerSec)
      return
    }
    this.#config = { ...this.#config, scrollSpeedThreshold: pxPerSec }
  }

  /** Query the DOM for matching content elements, filtering by config. Returns null on error. */
  #discoverNodes(): Element[] | null {
    let nodes: NodeListOf<Element>
    try {
      nodes = document.querySelectorAll(this.#config.selector)
    } catch {
      console.warn('[kntnt-engagement-metrics] Invalid selector:', this.#config.selector)
      return null
    }

    const { exclude } = this.#config
    const result: Element[] = []

    for (const node of nodes) {
      if (exclude && this.#isExcluded(node, exclude)) continue
      if (!('offsetHeight' in node) || (node as HTMLElement).offsetHeight === 0) continue
      if ((node.textContent ?? '').length === 0) continue
      result.push(node)
    }

    return result
  }

  /** Check whether a node matches the exclude selector or has a matching ancestor. */
  #isExcluded(node: Element, exclude: string): boolean {
    try {
      return node.closest(exclude) !== null
    } catch {
      console.warn('[kntnt-engagement-metrics] Invalid exclude selector:', exclude)
      return true // treat as excluded on invalid selector
    }
  }

  #handleIntersection(entries: IntersectionObserverEntry[]): void {
    let boundsChanged = false
    for (const entry of entries) {
      const element = this.#elementMap.get(entry.target)
      if (!element) continue

      element.updateVisibility(entry)

      // The entry carries the element's current position at no layout cost.
      // Skip entries without a root or without a size (a hidden element keeps
      // its last known position).
      const rect = entry.boundingClientRect
      if (entry.rootBounds && rect.height > 0 && element.node.isConnected) {
        const top = rect.top + window.scrollY
        this.#bounds.set(element.node, { top, bottom: top + rect.height })
        boundsChanged = true
      }
    }
    if (boundsChanged) this.#updateExtent()
  }

  #handleLoad = (): void => {
    if (this.#isActive) this.#measureBounds()
  }

  /**
   * Measure every tracked element's position in document coordinates. An
   * element without a size (hidden since start) keeps its last known position.
   */
  #measureBounds(): void {
    const scrollY = window.scrollY
    for (const element of this.#elements) {
      if (!element.node.isConnected) continue
      const rect = element.node.getBoundingClientRect()
      if (rect.height <= 0) continue
      this.#bounds.set(element.node, { top: rect.top + scrollY, bottom: rect.bottom + scrollY })
    }
    this.#updateExtent()
  }

  #updateExtent(): void {
    let top = Number.POSITIVE_INFINITY
    let bottom = Number.NEGATIVE_INFINITY
    for (const bounds of this.#bounds.values()) {
      if (bounds.top < top) top = bounds.top
      if (bounds.bottom > bottom) bottom = bounds.bottom
    }
    if (top <= bottom) {
      this.#extentTop = top
      this.#extentBottom = bottom
    }
  }

  /** Record the part of the document that is inside the viewport now. */
  #recordViewport(): void {
    const top = window.scrollY
    this.#coverage.add(top, top + window.innerHeight)
  }

  #handleScroll = (): void => {
    this.#recordViewport()

    const now = performance.now()
    const scrollY = window.scrollY
    const timeDelta = now - this.#lastScrollTime
    const distance = Math.abs(scrollY - this.#lastScrollY)

    if (timeDelta > 0) {
      const speed = (distance / timeDelta) * 1000 // px/sec
      if (speed > this.#config.scrollSpeedThreshold) {
        this.#isScrolling = true
      }
    }

    this.#lastScrollY = scrollY
    this.#lastScrollTime = now

    // Reset scroll cooldown
    if (this.#scrollTimeoutId !== null) {
      clearTimeout(this.#scrollTimeoutId)
    }
    this.#scrollTimeoutId = setTimeout(() => {
      this.#isScrolling = false
      this.#scrollTimeoutId = null
    }, this.#config.scrollCooldown)
  }

  #handleVisibilityChange = (): void => {
    const isVisible = document.visibilityState === 'visible'
    if (isVisible === this.#isPageVisible) return
    this.#isPageVisible = isVisible
    if (!this.#isActive) return

    // No ticks while hidden; on return, start a fresh interval so the
    // hidden time is not credited
    if (isVisible) {
      this.#scheduleFirstTick()
    } else {
      this.#cancelTick()
    }
  }

  #scheduleFirstTick(): void {
    this.#lastTickTime = performance.now()
    this.#scheduleTick()
  }

  #scheduleTick(): void {
    this.#cancelTick()
    this.#tickTimeoutId = setTimeout(this.#tick, this.#config.tickInterval)
  }

  #cancelTick(): void {
    if (this.#tickTimeoutId !== null) {
      clearTimeout(this.#tickTimeoutId)
      this.#tickTimeoutId = null
    }
  }

  #tick = (): void => {
    this.#tickTimeoutId = null
    if (!this.#isActive || !this.#isPageVisible) return

    // Credit the real time since the last tick, capped at two intervals
    const now = performance.now()
    const elapsedMs = Math.max(0, Math.min(now - this.#lastTickTime, 2 * this.#config.tickInterval))
    this.#lastTickTime = now

    this.#advanceTimers(elapsedMs / 1000)
    const metrics = this.#notifyListeners()

    if (metrics.readingRatio >= 1 && metrics.scanningRatio >= 1) {
      this.stop()
      return
    }

    this.#scheduleTick()
  }

  /** Advance the topmost unfinished visible element's timer by `elapsed` seconds. */
  #advanceTimers(elapsed: number): void {
    if (this.#isScrolling) return

    // Find the topmost unfinished element that is visible
    for (const element of this.#elements) {
      if (element.isFullyRead) continue
      if (element.visibilityRatio === 0) continue

      // Use the targetRatio computed at IO-callback time (snapshot-based)
      element.timer.targetRatio = element.computedTargetRatio
      if (element.timer.isAtTarget) continue
      element.timer.advance(elapsed)
      return // only one element per tick
    }
  }

  /** Compute metrics and notify all listeners. Returns the metrics snapshot. */
  #notifyListeners(): EngagementMetrics {
    const metrics = this.#computeMetrics()
    for (const listener of this.#listeners) {
      try {
        listener.update(metrics)
      } catch (e) {
        console.warn('[kntnt-engagement-metrics] Listener error:', e)
      }
    }
    return metrics
  }

  #computeMetrics(): EngagementMetrics {
    let readingTime = 0
    let contentTime = 0
    let readingLength = 0
    let contentLength = 0

    for (const element of this.#elements) {
      const timerProgress = element.readingProgress
      readingTime += element.timer.initialDuration * timerProgress
      contentTime += element.timer.initialDuration
      readingLength += element.charCount * timerProgress
      contentLength += element.charCount
    }

    // Scanning: the share of the content's extent that has been inside the
    // viewport. Positions and coverage are kept up to date by the callbacks,
    // so nothing here reads from the DOM.
    const readingRatio = contentLength > 0 ? readingLength / contentLength : 0
    const contentDepth = Math.max(0, this.#extentBottom - this.#extentTop)
    let scanningDepth = 0
    let scanningRatio = 0
    if (contentDepth > 0) {
      scanningDepth = this.#coverage.lengthWithin(this.#extentTop, this.#extentBottom)
      scanningRatio = Math.min(1, scanningDepth / contentDepth)
    } else if (this.#bounds.size > 0 && this.#coverage.includes(this.#extentTop)) {
      // Content without height counts as scanned once its position has been in view
      scanningRatio = 1
    }

    return {
      readingTime,
      contentTime,
      readingLength,
      contentLength,
      scanningDepth,
      contentDepth,
      readingRatio,
      scanningRatio,
      isActive: this.#isActive,
    }
  }
}
