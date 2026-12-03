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
  // file has run.
  const { mode, hotkey } = script?.dataset ?? {}
  const controller = new AbortController()
  let overlay: Overlay | undefined
  const attach = () => {
    const namespace = page.KntntEngagementMetrics
    // The brand, not mere truthiness, tells the core's namespace from an
    // element with id="KntntEngagementMetrics" (DOM clobbering).
    if (!namespace?.[brand]) {
      warn('the core is not loaded; load kntnt-engagement-metrics.min.js too')
      return
    }
    overlay = registerOverlay(namespace.measurer, { mode: mode as OverlayOptions['mode'], hotkey })
  }
  // Waiting until the document has been parsed lets the core's tag come
  // after this one: deferred scripts have all run by then.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attach, {
      once: true,
      signal: controller.signal,
    })
  } else {
    attach()
  }
  return () => {
    controller.abort()
    overlay?.destroy()
  }
}
