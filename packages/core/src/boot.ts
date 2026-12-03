import { version } from '../package.json'
import { parseDataset } from './config.js'
import { createMeasurer } from './measurer.js'
import type { Measurer } from './types.js'
import { warn } from './warn.js'

const brand = Symbol.for('kntnt-engagement-metrics')

/** `window.KntntEngagementMetrics`, as `docs/api-contracts.md` defines it. */
interface Namespace {
  readonly version: string
  readonly createMeasurer: typeof createMeasurer
  /** The measurer the script-tag file created from its script tag. */
  readonly measurer: Measurer
  readonly [brand]: true
}

/**
 * Sets up the script-tag file (ADR-0012): creates a measurer from the
 * script tag's `data-` attributes, puts it in the branded namespace
 * `window.KntntEngagementMetrics`, and starts it once the document has
 * been parsed.
 *
 * @param script - The script tag, `document.currentScript` while the file runs.
 */
export function boot(script: HTMLOrSVGScriptElement | null): void {
  // An older browser is not measured, and nothing tells the page so
  // (ADR-0005): mixing in figures from a simpler method would make the
  // reports harder to read than a known gap. The geometry batch needs
  // checkVisibility(), which Safari has had only since 17.4.
  if (!(globalThis.ResizeObserver && Intl.Segmenter && Element.prototype.checkVisibility)) {
    return
  }
  const page = window as unknown as { KntntEngagementMetrics?: Partial<Namespace> }
  // The brand, not mere truthiness, tells a copy of the library from an
  // element with id="KntntEngagementMetrics", which the browser exposes
  // under the same name (DOM clobbering).
  if (page.KntntEngagementMetrics?.[brand]) {
    warn('already loaded; ignoring this copy')
    return
  }
  const { config, manual } = parseDataset(script?.dataset ?? {})
  const measurer = createMeasurer(config)
  page.KntntEngagementMetrics = { version, createMeasurer, measurer, [brand]: true }
  // With data-start="manual", the site starts the measurer itself.
  if (manual) return
  // The text must be on the page before it is found. A tag with defer or
  // async, or at the end of the body, runs after that, and starts at once.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => measurer.start(), { once: true })
  } else {
    measurer.start()
  }
}
