# API contracts

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`, and the decisions behind them are in `docs/adr/`.

This document defines the public API of every package. Anything not listed here is internal and may change without notice.

## Installation forms

Every package ships in two forms:

- **ESM**, for bundlers. Named exports only.
- **IIFE**, a minified file for a plain `<script>` tag. It is configured with `data-` attributes on its own script tag and needs no inline script (ADR-0012). It reads them from `document.currentScript`, so it must be loaded as a classic script (with or without `defer` or `async`), not as `type="module"`.

```html
<script src="kntnt-engagement-metrics.min.js" data-reading-speed="1000" defer></script>
<script src="kntnt-engagement-metrics-matomo.min.js" defer></script>
```

```ts
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerMatomo } from '@kntnt/engagement-metrics-matomo'

const measurer = createMeasurer({ readingSpeed: 1000 })
registerMatomo(measurer)
measurer.start()
```

The add-ons' IIFE files listen for the core's DOM events (below), so the order in which the script tags load does not matter.

## Core: `@kntnt/engagement-metrics`

### `createMeasurer`

```ts
function createMeasurer(config?: Partial<Config>): Measurer
```

Creates a measurer with `config` merged over the defaults. It does not start measuring.

### `Measurer`

```ts
interface Measurer {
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

  /** Changes settings while running. Validated as in createMeasurer. */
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
```

### `Config`

| Field | Data attribute | Default | Meaning |
|---|---|---|---|
| `root` | `data-root` | `null` | CSS selector for the text root. `null` means the first `article`, else the first `main`, else `body`. A selector that matches nothing falls back to `body` with a warning. |
| `text` | `data-text` | `'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption'` | CSS selector for the text, matched inside the text root. |
| `exclude` | `data-exclude` | `'table, nav, form'` | CSS selector, matched inside the text root as `text` is. Text that matches it, or lies inside an element that matches it, is not measured, whether it is a text element or a part of one. The text root and what lies around it leave nothing out, so a form around the whole page does not. An element whose letters all match it is not text. A site's own value replaces the default, so it repeats `table, nav, form` to keep them left out. |
| `readingSpeed` | `data-reading-speed` | `1100` | Letters per minute (ADR-0004). At least 1. |
| `readingZone` | `data-reading-zone` | `[0.1, 0.8]` | The reading zone's top and bottom, as shares of the window's height from 0 at the top to 1 at the bottom (ADR-0002). |
| `scrollSpeed` | `data-scroll-speed` | `400` | Pixels per second at or above which scrolling is fast. |
| `scrollAverage` | `data-scroll-average` | `200` | Milliseconds over which the scroll speed is averaged. |
| `scrollRelease` | `data-scroll-release` | `500` | Milliseconds after the last fast scroll before the clock may run again. |
| `coverageInterval` | `data-coverage-interval` | `3000` | Milliseconds between checks for covered text while the clock runs, or while covered text is all that stops it. At least 1000. |
| `reportingThreshold` | `data-reporting-threshold` | `10` | Seconds of reading time before anything is reported (ADR-0008). |
| `readingTimeMilestones` | `data-reading-time-milestones` | `[10, 30, 60, 120, 300]` | Seconds. |
| `readingRatioMilestones` | `data-reading-ratio-milestones` | `[25, 50, 75, 90]` | Percent. |
| `scrollDepthMilestones` | `data-scroll-depth-milestones` | `[25, 50, 75, 100]` | Percent. |
| `observe` | `data-observe` | `false` | Rescan automatically when text is added inside the text root. |

**Data attributes.** Numbers are written as decimal numbers. Milestone lists, and the reading zone's top and bottom, are numbers separated by spaces, for example `data-scroll-depth-milestones="10 20 30 40 50 60 70 80 90 100"` and `data-reading-zone="0.1 0.8"`. A boolean is true when the attribute is present with an empty value or the value `true`. The IIFE also reads `data-start`: with the value `manual` it creates the measurer without starting it.

**Validation.** Every field is checked when given, whether at creation or in `configure()`:

- Numbers must be finite and within their range. Speeds, durations and the threshold must be greater than 0.
- `readingSpeed` must be at least 1 letter per minute. The clock credits the time since its last settle at this speed, and the timer can fire a millisecond apart. At a speed far below 1, as at `9e-323`, a millisecond's credit loses its precision or rounds to nothing, so the reading time can stop a hair short of a milestone, and the timer then wakes for it every millisecond while the page is shown, even where nobody does anything. A person who may change a CMS setting but not add scripts can set it (`docs/security.md`). A letter a minute is far slower than anyone reads, as the slowest rate in the README's table of reading speeds per script, about 220 letters a minute for Hindi, shows, and far above the speeds, below about 1e-303, at which the clock's arithmetic fails.
- `coverageInterval` must be at least 1000 ms. The check runs this often on a page where nobody does anything, while covered text is all that stops the clock, so a value near 0 would make it run many times a second, and a person who may change a CMS setting but not add scripts can set it (`docs/security.md`). Nothing needs it sooner: a pop-up that opens or closes over the text is noticed at most a second late.
- `readingZone` must be exactly two numbers, its top and bottom, with 0 ≤ top < bottom ≤ 1 and bottom − top ≥ 0.1.
- Milestones must be positive whole numbers, and shares must be at most 100. A fractional milestone is invalid, because ADR-0010's names have no room for a decimal point and GA4 rejects one in an event name. A list with a hole, such as `[10, , 30]`, which only the JavaScript API can make, is invalid too, because a hole is no number and would be reported as a milestone without a value. Only a list's own items are read, also in `readingZone`, so a hole stays a hole where a prototype has an item at its index, as a script or a prototype pollution bug could put there. A list is sorted and de-duplicated, and each of its items is read once, so that the list kept is the list checked.
- Selectors must parse.

An invalid field logs one `console.warn` and keeps its default, or its current value in `configure()`. A missing or `undefined` field takes its default silently. Only an object's own properties are read, so settings inherited from a prototype are ignored. Nothing throws, because values often come from CMS settings.

### `Metrics`

```ts
interface Metrics {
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
```

### `Report`

```ts
type Report = MilestoneReport | SummaryReport

interface MilestoneReport {
  readonly type: 'milestone'
  readonly metric: 'readingTime' | 'readingRatio' | 'scrollDepth'
  /** The milestone as configured: seconds for readingTime, percent otherwise. */
  readonly value: number
  readonly metrics: Metrics
}

interface SummaryReport {
  readonly type: 'summary'
  /** Whole seconds of reading time added since the previous summary, at least 1. */
  readonly addedReadingTime: number
  readonly metrics: Metrics
}
```

Reports are frozen. The rules for when they are emitted are in `docs/algorithm.md`, under *Reporting*.

### DOM events

Every report is also dispatched on `document` as a `CustomEvent` whose `detail` is the report:

| Event type | Report |
|---|---|
| `kntnt-engagement-metrics:milestone` | `MilestoneReport` |
| `kntnt-engagement-metrics:summary` | `SummaryReport` |

The events do not bubble and cannot be cancelled. They are dispatched after the receivers registered with `subscribe()` have been called.

When `stop()` or `reset()` ends a page view, the core then dispatches `kntnt-engagement-metrics:end` on `document`, an `Event` with no detail, which neither bubbles nor can be cancelled. It comes last in `stop()`, after the summary, before `stop()` returns, and only when a page view was running. No report of the ended page view comes after it. When a receiver calls `stop()` or `reset()` while a report is delivered, the report first reaches the receivers after it and `document`. When a listener on `document` does, the listeners after it never hear that report, because they could hear it only after the end. It is not a report and goes to no `subscribe()` receiver: an add-on built for the two kinds of report would send a third as one of them. An add-on that holds reports until its tool is ready sends or drops them on it, as when the page is left, so that an earlier view's reports never reach a tool that becomes ready on a later one (`docs/algorithm.md`, *The end of a page view*). Any script can dispatch it too, and with several measurers on one page, it does not say whose page view ended.

### `Inspection` (unstable)

```ts
interface Inspection {
  readonly metrics: Metrics
  readonly clock: 'running' | 'stopped'
  /** Why the clock is stopped, or null while it runs. */
  readonly stoppedBy: 'hidden' | 'absent' | 'fast-scroll' | 'zone-empty' | 'no-text' | null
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
```

### IIFE global

```ts
window.KntntEngagementMetrics = {
  version: string,
  createMeasurer: (config?: Partial<Config>) => Measurer,
  /** The measurer the IIFE created from its script tag. */
  measurer: Measurer,
}
```

- **The brand:** the object carries `[Symbol.for('kntnt-engagement-metrics')]: true`. Code that looks for the namespace, including the IIFE's own guard against double loading, checks this brand rather than mere truthiness. An element with `id="KntntEngagementMetrics"` therefore cannot disable the library through DOM clobbering.
- **Double loading:** if a branded namespace already exists, a second copy logs a warning and does nothing.
- **Starting:** unless `data-start="manual"` is set, the IIFE starts the measurer once the document has been parsed, immediately if it already has been.

## Matomo add-on: `@kntnt/engagement-metrics-matomo`

```ts
/** Sends the measurer's reports to Matomo. Returns a function that stops it. */
function registerMatomo(measurer: Measurer): () => void
```

The IIFE takes no attributes. It listens for the core's DOM events.

**Events sent** (ADR-0010). Each is `_paq.push(['trackEvent', 'Reading', action, document.title, value?])`:

| Report | Action | Value |
|---|---|---|
| Reading time milestone *n* | `read ns`, e.g. `read 30s` | none |
| Reading ratio milestone *n* | `read n%`, e.g. `read 50%` | none |
| Scroll depth milestone *n* | `scroll n%`, e.g. `scroll 75%` | none |
| Summary | `read time` | `addedReadingTime` |

**Delivery** (ADR-0011):

- The add-on pushes only after Matomo has loaded and applied its settings, that is when `window.Matomo?.initialized === true` and `Matomo.getAsyncTrackers().length > 0`. It checks this before each push, also of reports that waited, because a push runs the tracker's code, which may leave Matomo not ready. The rest then keep waiting. One flush pushes no more reports than waited when it began, so that a push that sends a report back cannot keep it pushing for ever: the report sent back waits for the next flush.
- Until then, reports wait in a queue. The queue is flushed when a later report arrives and Matomo is ready, and when the page is hidden. If Matomo never becomes ready, the queue is dropped when the page view ends, and one `console.warn` says so. The page view ends when the page is left, and when the core's `kntnt-engagement-metrics:end` says that `stop()` or `reset()` ended it. An earlier view of a single-page app thus never sends its reports, with its title, to a Matomo that becomes ready on a later view.
- The add-on never calls `Matomo.getAsyncTracker()`, which creates a tracker as a side effect, nor `getTracker()`, nor any consent API.
- A throwing tracker is caught.

## GA4 add-on: `@kntnt/engagement-metrics-gtag`

```ts
interface GtagOptions {
  /** G- measurement IDs to send to, once the page has loaded them. Default: detect the IDs on the page. */
  measurementIds?: string[]
}

/** Sends the measurer's reports to GA4. Returns a function that stops it. */
function registerGtag(measurer: Measurer, options?: GtagOptions): () => void
```

`measurementIds` must be a list of strings. Only its own items are read, once, when the add-on is registered, and the add-on sends to that copy, to those of its IDs that the page has loaded (see *Delivery*). A list with a hole, such as `['G-AAA111', , 'G-BBB222']`, which only the JavaScript API can make, is invalid, also where a prototype has an item at the hole's index, as a script or a prototype pollution bug could put there. A hole would otherwise put `undefined` in `send_to`, or send to an ID the site never gave. An invalid list logs one `console.warn`, and the add-on sends as without it, to the IDs on the page.

The IIFE reads `data-measurement-id`, which takes one or more G- IDs separated by spaces, and listens for the core's DOM events.

**Events sent** (ADR-0010):

| Report | Event name | Extra parameter |
|---|---|---|
| Reading time milestone *n* | `read_ns`, e.g. `read_30s` | — |
| Reading ratio milestone *n* | `read_npct`, e.g. `read_50pct` | — |
| Scroll depth milestone *n* | `scroll_npct`, e.g. `scroll_75pct` | — |
| Summary | `read_time` | `read_seconds`: `addedReadingTime` |

Every event also carries these parameters, all whole numbers rounded down:

- `reading_time`, in seconds;
- `reading_ratio`, in percent;
- `scroll_depth`, in percent.

**Delivery** (ADR-0011). The add-on decides how to send each time it sends, because GA may load late:

1. **The send function:** if `window.gtag` is a function, the add-on calls it. Otherwise it pushes `arguments` to the data layer, as Google's own snippet does. The data layer is `window.dataLayer`, unless `window.google_tag_manager` names exactly one other data layer.
2. **`send_to`:** the add-on collects the G- IDs loaded on the page:
   - the `destinations` of each container in `window.google_tag_data?.tidr?.container`;
   - the keys of `window.google_tag_manager` that begin with `G-`.

   Without configured IDs, if it finds any, it adds `send_to` with them. If it finds none, it sends without `send_to`, which reaches every ID set up with an in-page `config` command. It never adds an ID that is not on the page.
3. **Configured IDs** (ADR-0011, amended 2026-12-07): with configured IDs, the add-on adds `send_to` with those of them that it finds loaded, in the order given, and never sends to one that it does not find. While it finds none of them, or no send function, the events wait in a queue. The queue is flushed when a later report arrives and when the page is hidden. If the events still wait when the page view ends, the queue is dropped, and one `console.warn` says so. A waiting event is never sent without `send_to` instead.
4. **No consent calls:** the add-on never calls `gtag('consent', …)`.
5. **Errors:** a throwing `gtag` is caught.

## Overlay: `@kntnt/engagement-metrics-overlay`

A developer tool. It is never to be loaded in production.

```ts
interface OverlayOptions {
  /** Default: 'inspect'. */
  mode?: 'inspect' | 'check'
  /** KeyboardEvent.code toggled with Ctrl+Shift. Default: 'KeyD'. */
  hotkey?: string
}

function registerOverlay(measurer: Measurer, options?: OverlayOptions): { destroy(): void }
```

The IIFE reads `data-mode` and `data-hotkey`. It finds the measurer through the branded namespace once the document has been parsed.

- **Inspect mode** shows two things:
  - **The page layer:** the reading zone as a band, covered strips, and the credited and uncredited parts of each text element. It is drawn in its own layer from `inspect()` and never touches the page's elements.
  - **The HUD:** the metrics, the clock's state and why it is stopped, the latest reports, and sliders for reading speed, the zone's top and bottom, and scroll speed, which call `configure()`. The zone's sliders keep its top at least 10 % of the window above its bottom.
- **Check mode** is for the rough check (ADR-0014) and shows only a small start and stop button:
  - **Start** records the time and the current metrics.
  - **Stop** shows the time that has passed, together with how much the reading time, reading ratio and scroll depth changed between start and stop. The reading ratio and scroll depth fall when text opens (ADR-0016), so their change can be negative. It also offers the result as JSON to copy, with the URL, the title and the settings. The URL of an `http:` or `https:` page is without its query and fragment, that of a page opened from a file is only the file's name, and that of any other page, such as a `data:` or `blob:` page, is only its scheme. Nothing is sent anywhere. The URL keeps its path, because the path names the page. The URL and the title can therefore name a private page, such as a preview whose path names a reader or a draft, so the JSON is to be shared only for a public page.

The overlay renders in a closed Shadow DOM. It builds its DOM without `innerHTML`, and it uses constructable stylesheets where the browser allows it.
