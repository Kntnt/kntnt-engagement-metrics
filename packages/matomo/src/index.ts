import type { Measurer } from '@kntnt/engagement-metrics'
import { connect } from './connect.js'

/**
 * Sends the measurer's reports to the Matomo already on the page, as the
 * events of ADR-0010. Reports wait until Matomo has loaded and applied its
 * settings, so that a Tag Manager container's consent settings hold for
 * them too (ADR-0011). It never loads Matomo, creates a tracker or touches
 * consent.
 *
 * @param measurer - The measurer whose reports to send.
 * @returns A function that stops it.
 *
 * @example
 * const measurer = createMeasurer()
 * registerMatomo(measurer)
 * measurer.start()
 */
export function registerMatomo(measurer: Measurer): () => void {
  return connect((receiver) => measurer.subscribe(receiver))
}
