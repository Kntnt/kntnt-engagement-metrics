import { connect } from './connect.js'
import { listen } from './dom.js'
import { reportIn } from './report.js'
import { guard, warn } from './warn.js'

const loaded = Symbol.for('kntnt-engagement-metrics-matomo')

/** The core's DOM events, one per kind of report. */
const types = ['kntnt-engagement-metrics:milestone', 'kntnt-engagement-metrics:summary']

/**
 * Sets up the add-on's script-tag file: sends the reports that the core
 * dispatches as DOM events on `document`. It needs nothing from the core's
 * namespace, so the two files may load in either order.
 *
 * @returns A function that stops it again, for tests.
 */
export function boot(): () => void {
  const page = window as unknown as Record<symbol, true | undefined>
  // A second copy would send every event twice.
  if (page[loaded]) {
    warn('already loaded; ignoring this copy')
    return () => {}
  }
  page[loaded] = true
  return connect((receiver) => {
    const controller = new AbortController()
    let ignored = false
    // Any script can dispatch these events, with any detail. Only a report
    // is sent, one without is ignored with one warning, and nothing is
    // thrown into the page. reportIn() catches what a detail throws, and the
    // sender what Matomo throws, so the guard warns only of what the add-on
    // did not foresee.
    const receive = guard((event: Event) => {
      const report = reportIn(event)
      if (report) return receiver(report)
      if (!ignored) warn(`ignored a ${event.type} event that carries no report`)
      ignored = true
    })
    for (const type of types) {
      // once: false is said, not left out: the browser reads a member that
      // is left out from Object.prototype, where a once: true would remove
      // the listener after its first report.
      listen(type, receive, { once: false, signal: controller.signal })
    }
    return () => controller.abort()
  })
}
