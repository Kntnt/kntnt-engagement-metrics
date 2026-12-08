import type { Measurer } from '@kntnt/engagement-metrics'
import { connect } from './connect.js'
import { own } from './tool.js'

/** Settings for the GA4 add-on. */
export interface GtagOptions {
  /**
   * G- measurement IDs to send to. Each report goes only to those of them
   * that the page has loaded when it is sent, because an event sent to an
   * ID that is not loaded makes Google load GA for it, past a site that
   * holds GA back until the visitor consents. While the page has loaded
   * none of them, the reports wait, and those still waiting when the page
   * view ends are dropped. Only the list's own items are read, once, when
   * the add-on is registered. A list with a hole, or with an item that is
   * not a string, is ignored with one warning. Default: the IDs loaded on
   * the page.
   */
  measurementIds?: string[]
}

/**
 * Sends the measurer's reports to GA4, through the `gtag` or data layer
 * already on the page (ADR-0011), as the events of ADR-0010. The core
 * decides what is reported and when; this only decides how.
 *
 * @param measurer - The measurer whose reports to send.
 * @param options - Where to send them.
 * @returns A function that stops it. Reports that still wait for the given
 *   IDs then go to those of them that the page has loaded since, or are
 *   dropped if it has loaded none.
 * @example
 * const measurer = createMeasurer()
 * registerGtag(measurer)
 * measurer.start()
 */
export function registerGtag(measurer: Measurer, options: GtagOptions = {}): () => void {
  // Only the options' own IDs: a plain object inherits from
  // Object.prototype, where a prototype pollution bug elsewhere on the page
  // could set them.
  const ids = own(options, 'measurementIds') as string[] | undefined
  return connect(ids, (receiver) => measurer.subscribe(receiver))
}
