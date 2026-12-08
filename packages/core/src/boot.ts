import { version } from '../package.json'
import { parseDataset } from './config.js'
import { createMeasurer } from './measurer.js'
import { supported } from './support.js'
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
  // An older browser gets no namespace either (ADR-0005).
  if (!supported()) return
  const page = window as unknown as { KntntEngagementMetrics?: unknown }
  if (loaded(page)) {
    warn('already loaded; ignoring this copy')
    return
  }
  const { config, manual } = parseDataset(script?.dataset ?? {})
  const measurer = createMeasurer(config)
  page.KntntEngagementMetrics = { version, createMeasurer, measurer, [brand]: true }
  // With data-start="manual", the site starts the measurer itself. Else it
  // starts once the document has been parsed: at once from a tag with defer
  // or async, or at the end of the body. From a tag in the head without
  // them, start() waits, and a stop() from the site's own script before
  // then cancels it.
  if (!manual) measurer.start()
}

/**
 * Whether a copy of the core has already set up the namespace. The brand,
 * not mere truthiness, tells it from what a name in the page puts in its
 * place: an element with id="KntntEngagementMetrics", or the window of a
 * frame of that name, whose properties throw when the frame is of another
 * origin. Such a name counts as no namespace.
 *
 * @param page - The window.
 * @returns True if the namespace is the core's.
 */
function loaded(page: { KntntEngagementMetrics?: unknown }): boolean {
  try {
    const namespace = page.KntntEngagementMetrics
    return typeof namespace === 'object' && !!(namespace as Partial<Namespace> | null)?.[brand]
  } catch {
    return false
  }
}
