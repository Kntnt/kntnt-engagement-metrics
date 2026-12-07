import type { Measurer } from '@kntnt/engagement-metrics'
import { callDocument, fromDocument } from './dom.js'
import { type Overlay, type OverlayOptions, registerOverlay } from './overlay.js'
import { guard, warn } from './warn.js'

const brand = Symbol.for('kntnt-engagement-metrics')
const loaded = Symbol.for('kntnt-engagement-metrics-overlay')

/** What the overlay's script-tag file reads from, and leaves on, `window`. */
interface Page {
  /** The core's namespace, if its script-tag file has run. */
  readonly KntntEngagementMetrics?: unknown
  /** Set by the first copy of this file. */
  [loaded]?: true
}

/** The core's namespace, as far as the overlay reads it. */
interface Namespace {
  readonly measurer: Measurer
  readonly [brand]?: true
}

/**
 * The core's namespace, if its script-tag file has run. The brand, not mere
 * truthiness, tells it from what a name in the page puts in its place: an
 * element with id="KntntEngagementMetrics", or the window of a frame of
 * that name, whose properties throw when the frame is of another origin.
 * Such a name counts as no namespace.
 *
 * @param page - The window.
 * @returns The namespace, or undefined.
 */
function namespaceOf(page: Page): Namespace | undefined {
  try {
    const namespace = page.KntntEngagementMetrics as Namespace | null | undefined
    return typeof namespace === 'object' && namespace?.[brand] ? namespace : undefined
  } catch {
    return undefined
  }
}

/**
 * Sets up the overlay's script-tag file (ADR-0012): reads `data-mode` and
 * `data-hotkey` from its script tag, and shows the measurer from the core's
 * branded namespace once the document has been parsed.
 *
 * @param script - The script tag that runs, or null if it is not one (see dom.ts).
 * @returns A function that removes the overlay again, for tests.
 */
export function boot(script: HTMLOrSVGScriptElement | null): () => void {
  const page = window as unknown as Page
  if (page[loaded]) {
    warn('already loaded; ignoring this copy')
    return () => {}
  }
  page[loaded] = true
  // The attributes are read now: document.currentScript is null once the
  // file has run. Only the tag's own: for a name the tag does not have, the
  // dataset gives the property of its prototype chain, which ends in
  // Object.prototype.
  const dataset = script?.dataset ?? {}
  const [mode, hotkey] = ['mode', 'hotkey'].map((key) =>
    Object.hasOwn(dataset, key) ? dataset[key] : undefined,
  )
  const controller = new AbortController()
  let overlay: Overlay | undefined
  const attach = guard(() => {
    // Whichever event comes first attaches, once.
    controller.abort()
    const namespace = namespaceOf(page)
    if (!namespace) {
      warn('the core is not loaded; load kntnt-engagement-metrics.min.js too')
      return
    }
    overlay = registerOverlay(namespace.measurer, { mode: mode as OverlayOptions['mode'], hotkey })
  })
  // The core's tag may come after this one. Every tag without async has run
  // by DOMContentLoaded, including deferred ones, which run after parsing
  // while the document is still "interactive". An async tag may run after
  // DOMContentLoaded, in that same state; only load is left to wait for.
  if (fromDocument('readyState') === 'complete') {
    attach()
  } else {
    const { signal } = controller
    callDocument('addEventListener', 'DOMContentLoaded', attach, { signal })
    window.addEventListener('load', attach, { signal })
  }
  return () => {
    controller.abort()
    overlay?.destroy()
  }
}
