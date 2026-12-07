/**
 * The settings of a measurer. Every field has a default, and an invalid value
 * keeps the default (or the current value in `configure()`) with one warning,
 * because values often come from CMS settings that nobody checks.
 */
export interface Config {
  /** CSS selector for the text root. `null` means the first `article`, else `main`, else `body`. */
  readonly root: string | null
  /** CSS selector for the text, matched inside the text root. */
  readonly text: string
  /**
   * CSS selector for text that is not measured, together with everything
   * inside it, whether it is a text element or a part of one. Like `text`, it
   * is matched inside the text root, so neither the root nor what lies
   * around it leaves anything out (ADR-0016).
   */
  readonly exclude: string
  /** Letters per minute (ADR-0004). */
  readonly readingSpeed: number
  /**
   * The reading zone's top and bottom as shares of the window's height, from
   * 0 at the top to 1 at the bottom, at least 0.1 apart (ADR-0002).
   */
  readonly readingZone: readonly [top: number, bottom: number]
  /** Pixels per second at or above which scrolling is fast. */
  readonly scrollSpeed: number
  /** Milliseconds over which the scroll speed is averaged. */
  readonly scrollAverage: number
  /** Milliseconds after the last fast scroll before the clock may run again. */
  readonly scrollRelease: number
  /** Milliseconds between checks for covered text while the clock runs. */
  readonly coverageInterval: number
  /** Seconds of reading time before anything is reported (ADR-0008). */
  readonly reportingThreshold: number
  /** Reading time milestones, in whole seconds. */
  readonly readingTimeMilestones: readonly number[]
  /** Reading ratio milestones, in whole percent. */
  readonly readingRatioMilestones: readonly number[]
  /** Scroll depth milestones, in whole percent. */
  readonly scrollDepthMilestones: readonly number[]
  /** Rescan automatically when text is added inside the text root. */
  readonly observe: boolean
}

/** What the core has measured so far in the current page view. */
export interface Metrics {
  /** Seconds the clock has run. */
  readonly readingTime: number
  /**
   * Credited rendered letters ÷ all rendered letters, 0–1. It can fall when
   * text opens (ADR-0016).
   */
  readonly readingRatio: number
  /** Rendered letters above the lowest point seen ÷ all rendered letters, 0–1. */
  readonly scrollDepth: number
}

/** What the core emits, to `subscribe()` receivers and then as a DOM event (ADR-0007). */
export type Report = MilestoneReport | SummaryReport

/** A milestone reached, emitted once per page view (ADR-0009). */
export interface MilestoneReport {
  readonly type: 'milestone'
  readonly metric: 'readingTime' | 'readingRatio' | 'scrollDepth'
  /** The milestone as configured: seconds for readingTime, percent otherwise. */
  readonly value: number
  readonly metrics: Metrics
}

/**
 * The reading time not yet reported, emitted each time the page is hidden
 * (ADR-0009). Summing the summaries of a page view gives its reading time in
 * whole seconds.
 */
export interface SummaryReport {
  readonly type: 'summary'
  /** Whole seconds of reading time added since the previous summary, at least 1. */
  readonly addedReadingTime: number
  readonly metrics: Metrics
}

/** Why the clock is stopped, as `inspect()` reports it. */
export type StoppedBy = 'hidden' | 'absent' | 'fast-scroll' | 'zone-empty' | 'no-text'

/**
 * A frozen diagnostic snapshot for the overlay. Unstable: its shape may change
 * in any release.
 */
export interface Inspection {
  readonly metrics: Metrics
  readonly clock: 'running' | 'stopped'
  /** Why the clock is stopped, or null while it runs. */
  readonly stoppedBy: StoppedBy | null
  /**
   * The reading zone in window coordinates (px from the top of the window),
   * cut to the page's frame where it has one (ADR-0016).
   */
  readonly zone: { readonly top: number; readonly bottom: number }
  /** Covered strips in window coordinates. */
  readonly covered: ReadonlyArray<readonly [number, number]>
  /**
   * The text that is still on the page, in its own document tree, while a
   * page view runs. Text removed from the page, or moved into another
   * document or into a shadow root, is left out, though its credit stays
   * until a rescan, and a stopped measurer lists none.
   */
  readonly text: ReadonlyArray<{
    readonly node: Element
    /**
     * The letters of the element's rendered parts that are in sight and that
     * no clip cuts away, in whole letters, as of the latest measurement
     * (ADR-0016).
     */
    readonly letters: number
    /**
     * The element's box cut to the clips around it, in window coordinates,
     * as of the latest measurement. It is empty for text without rendered
     * letters, such as text out of sight (ADR-0016).
     */
    readonly box: { readonly top: number; readonly bottom: number }
    /** Credited shares of the box's height, 0 = top, 1 = bottom. */
    readonly credited: ReadonlyArray<readonly [number, number]>
  }>
  readonly letters: {
    /**
     * The rendered letters of all the text, those that are in sight and that
     * no clip cuts away, as of the latest measurement.
     */
    readonly total: number
    /**
     * The credited letters of the rendered text. Credit waiting for its part
     * to be shown again counts once it is.
     */
    readonly credited: number
  }
  readonly config: Readonly<Config>
}

/** Measures one page view at a time. Created by `createMeasurer()`. */
export interface Measurer {
  /**
   * Starts a page view. Does nothing if one is already running. Called while
   * the document is still being parsed, it starts once it has been.
   */
  start(): void

  /**
   * Ends the page view: emits a summary of any unreported reading time,
   * then removes every listener, observer and timer, and lets go of the
   * text, while `getMetrics()` keeps the final metrics. Last, it dispatches
   * `kntnt-engagement-metrics:end` on `document`. Called while `start()`
   * waits for the document to be parsed, it cancels the start.
   */
  stop(): void

  /**
   * Ends the page view, as `stop()` does, and starts a new one: finds the
   * text again, and re-arms the reporting threshold and every milestone.
   * For a single-page app that changes its view.
   */
  reset(): void

  /**
   * Finds the text again within the same page view. Credited letters in
   * text that is still on the page stay credited.
   */
  rescan(): void

  /** Changes settings while running. Validated as in `createMeasurer()`. */
  configure(config: Partial<Config>): void

  /**
   * Registers a receiver for reports. Returns a function that unregisters
   * it. A receiver that throws affects neither other receivers nor the
   * measurement; the error is logged once with console.warn. A receiver
   * that is not a function is ignored, with one console.warn, and the
   * function returned does nothing. Each report goes once to each receiver
   * registered when it is emitted: one that subscribes during a report gets
   * the next, and one unregistered during a report is skipped.
   */
  subscribe(receiver: (report: Report) => void): () => void

  /** The current metrics. */
  getMetrics(): Metrics

  /**
   * A frozen diagnostic snapshot for the overlay. Unstable: its shape may
   * change in any release.
   */
  inspect(): Inspection

  /** True while a page view is running. */
  readonly isRunning: boolean
}
