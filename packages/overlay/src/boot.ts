import type { Measurer } from '@kntnt/engagement-metrics'
import { type Overlay, type OverlayOptions, registerOverlay } from './overlay.js'
import { warn } from './warn.js'

const brand = Symbol.for('kntnt-engagement-metrics')
const loaded = Symbol.for('kntnt-engagement-metrics-overlay')

/** What the overlay's script-tag file reads from, and leaves on, `window`. */
interface Page {
  /** The core's namespace, if its script-tag file has run. */
  readonly KntntEngagementMetrics?: { readonly measurer: Measurer; readonly [brand]?: true }
  /** Set by the first copy of this file. */
  [loaded]?: true
}

/**
 * Sets up the overlay's script-tag file (ADR-0012): reads `data-mode` and
 * `data-hotkey` from its script tag, and shows the measurer from the core's
 * branded namespace once the document has been parsed.
 *
 * @param script - The script tag, `document.currentScript` while the file runs.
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
  // Object.prototype. A browser without Object.hasOwn, which the core never
  // measures in, gets the defaults and raises nothing (ADR-0005).
  const dataset = script?.dataset ?? {}
  const [mode, hotkey] = ['mode', 'hotkey'].map((key) =>
    Object.hasOwn?.(dataset, key) ? dataset[key] : undefined,
  )
  const controller = new AbortController()
  let overlay: Overlay | undefined
  const attach = () => {
    // Whichever event comes first attaches, once.
    controller.abort()
    const namespace = page.KntntEngagementMetrics
    // The brand, not mere truthiness, tells the core's namespace from an
    // element with id="KntntEngagementMetrics" (DOM clobbering).
    if (!namespace?.[brand]) {
      warn('the core is not loaded; load kntnt-engagement-metrics.min.js too')
      return
    }
    overlay = registerOverlay(namespace.measurer, { mode: mode as OverlayOptions['mode'], hotkey })
  }
  // The core's tag may come after this one. Every tag without async has run
  // by DOMContentLoaded, including deferred ones, which run after parsing
  // while the document is still "interactive". An async tag may run after
  // DOMContentLoaded, in that same state; only load is left to wait for.
  if (document.readyState === 'complete') {
    attach()
  } else {
    // Without a prototype: the browser reads a member that is left out from
    // Object.prototype, where a script could have set it.
    const options = { __proto__: null, signal: controller.signal } as AddEventListenerOptions
    document.addEventListener('DOMContentLoaded', attach, options)
    window.addEventListener('load', attach, options)
  }
  return () => {
    controller.abort()
    overlay?.destroy()
  }
}
