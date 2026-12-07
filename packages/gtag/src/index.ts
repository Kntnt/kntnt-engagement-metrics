import type { Measurer } from '@kntnt/engagement-metrics'
import { gtagEvent } from './send.js'
import { createSender, own } from './tool.js'

/** Settings for the GA4 add-on. */
export interface GtagOptions {
  /**
   * G- measurement IDs to send to, used as given. Give only IDs the page
   * already loads: an ID that is not on the page makes Google load GA
   * itself, past a site that holds GA back until the visitor consents.
   * Only the list's own items are read, once, when the add-on is
   * registered. A list with a hole, or with an item that is not a string,
   * is ignored with one warning. Default: the IDs loaded on the page.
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
 * @returns A function that stops it.
 * @example
 * const measurer = createMeasurer()
 * registerGtag(measurer)
 * measurer.start()
 */
export function registerGtag(measurer: Measurer, options: GtagOptions = {}): () => void {
  // Only the options' own IDs: a plain object inherits from
  // Object.prototype, where a prototype pollution bug elsewhere on the page
  // could set them.
  const send = createSender(own(options, 'measurementIds') as string[] | undefined)
  return measurer.subscribe((report) => send(gtagEvent(report)))
}
