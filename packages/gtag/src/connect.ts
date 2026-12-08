import type { Report } from '@kntnt/engagement-metrics'
import { fromDocument, listen } from './dom.js'
import { gtagEvent } from './send.js'
import { createSender } from './tool.js'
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
 * Starts sending reports to the page's GA4. Both entry points share it:
 * registerGtag() receives the reports through `subscribe()`, and the
 * script-tag file through the core's DOM events.
 *
 * @param measurementIds - IDs to send to, once the page has loaded them.
 *   Without any, the IDs loaded on the page.
 * @param subscribe - Registers a receiver for the reports, and returns a
 *   function that unregisters it.
 * @returns A function that stops it, sending or dropping what waits.
 */
export function connect(
  measurementIds: readonly string[] | undefined,
  subscribe: (receiver: (report: Report) => void) => () => void,
): () => void {
  const sender = createSender(measurementIds)
  const controller = new AbortController()
  const options = listening(controller.signal)
  // Reports wait only for a configured ID that the page has not loaded yet.
  // A hidden page may never be shown again, so what waits goes now if the
  // page has loaded one without a later report to carry it. The document is
  // read through its prototype (see dom.ts), and the listeners are guarded,
  // so that no error reaches the page from them.
  listen(
    'visibilitychange',
    guard(() => {
      if (fromDocument('visibilityState') === 'hidden') sender.flush()
    }),
    options,
  )
  // The page view ends when the page is left. pagehide also covers a page
  // closed without being hidden first. A page put in the back/forward cache
  // may come back with its page view going on, so what waits is kept, and
  // sent now if it can be.
  window.addEventListener(
    'pagehide',
    guard((event: Event) =>
      (event as PageTransitionEvent).persisted ? sender.flush() : sender.end(),
    ),
    options,
  )
  // The page view also ends when the core is stopped or reset, as a
  // single-page app resets it for each view. What waits then must not
  // reach an ID that the page loads on a later view. The core tells it with
  // a DOM event, which the ESM entry hears too. With several measurers on
  // one page, each registration hears every measurer's end. It then drops
  // what waits only while the page has loaded none of its IDs, so it sends
  // less, never more. Through the prototype, as the add-on's other
  // listeners on the document, for a name in the page can take the place of
  // the document's addEventListener.
  listen('kntnt-engagement-metrics:end', guard(sender.end), options)
  const unsubscribe = subscribe((report) => sender.send(gtagEvent(report)))
  return () => {
    unsubscribe()
    controller.abort()
    sender.end()
  }
}
