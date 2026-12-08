import type { Report } from '@kntnt/engagement-metrics'
import { fromDocument, listen } from './dom.js'
import { createSender } from './send.js'
import { findMatomo } from './tool.js'
import { guard } from './warn.js'

/**
 * The options of the add-on's listeners, which `signal` removes. They have
 * no prototype, because the browser reads a member that is left out from
 * Object.prototype, where a once: true would remove each listener after its
 * first event.
 *
 * @param signal - Removes the listeners.
 * @returns The options to listen with.
 */
export const listening = (signal: AbortSignal) =>
  ({ __proto__: null, signal }) as AddEventListenerOptions

/**
 * Starts sending reports to the page's Matomo. Both entry points share it:
 * registerMatomo() receives the reports through `subscribe()`, and the
 * script-tag file through the core's DOM events.
 *
 * @param subscribe - Registers a receiver for the reports, and returns a
 *   function that unregisters it.
 * @returns A function that stops it, sending or dropping what waits.
 */
export function connect(subscribe: (receiver: (report: Report) => void) => () => void): () => void {
  const sender = createSender(findMatomo())
  const controller = new AbortController()
  const options = listening(controller.signal)
  // A hidden page may never be shown again, so what waits goes now if
  // Matomo has become ready without a later report to carry it. The
  // listeners are guarded, so that no error reaches the page from them.
  listen(
    'visibilitychange',
    guard(() => {
      if (fromDocument('visibilityState') === 'hidden') sender.flush()
    }),
    options,
  )
  // The page view ends when the page is left. pagehide also covers a page
  // closed without being hidden first. A page put in the back/forward cache
  // may come back with its page view going on, so what waits is kept for
  // Matomo, and sent now if it is ready.
  window.addEventListener(
    'pagehide',
    guard((event: Event) =>
      (event as PageTransitionEvent).persisted ? sender.flush() : sender.end(),
    ),
    options,
  )
  // The page view also ends when the core is stopped or reset, as a
  // single-page app resets it for each view. What waits then must not
  // reach a Matomo that becomes ready on a later view, with the earlier
  // view's title. The core tells it with a DOM event, which the ESM entry
  // hears too. With several measurers on one page, each registration hears
  // every measurer's end. It then drops what waits only while Matomo is
  // not ready, so it sends less, never more. Through the prototype, as the
  // add-on's other listeners on the document, for a name in the page can
  // take the place of the document's addEventListener.
  listen('kntnt-engagement-metrics:end', guard(sender.end), options)
  const unsubscribe = subscribe(sender.send)
  return () => {
    unsubscribe()
    controller.abort()
    sender.end()
  }
}
