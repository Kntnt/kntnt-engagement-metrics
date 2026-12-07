import { connect } from './connect.js'
import { reportIn } from './report.js'
import { warn } from './warn.js'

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
    const receive = (event: Event) => {
      // Any script can dispatch these events, with any detail. Only a
      // report is sent, one without is ignored with one warning, and
      // nothing is thrown into the page.
      try {
        const report = reportIn(event)
        if (report) return receiver(report)
        if (!ignored) warn(`ignored a ${event.type} event that carries no report`)
        ignored = true
      } catch {
        // The sender catches what Matomo throws, and reportIn() what a
        // detail throws, so this only keeps anything else, such as a stack
        // that has run out, from reaching the page.
      }
    }
    for (const type of types) {
      // Options without a prototype: the browser reads a member that is
      // left out from Object.prototype, where a once: true would remove the
      // listener after its first report.
      document.addEventListener(type, receive, {
        __proto__: null,
        signal: controller.signal,
      } as AddEventListenerOptions)
    }
    return () => controller.abort()
  })
}
