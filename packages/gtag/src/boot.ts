import type { Report } from '@kntnt/engagement-metrics'
import { gtagEvent } from './send.js'
import { createSender } from './tool.js'
import { warn } from './warn.js'

const loaded = Symbol.for('kntnt-engagement-metrics-gtag')

/** What the add-on's script-tag file leaves on `window`. */
interface Page {
  /** Set by the first copy of this file. */
  [loaded]?: true
}

/**
 * Sets up the add-on's script-tag file (ADR-0012): sends the core's
 * reports, which it hears as DOM events on `document`, to GA4. It needs
 * nothing from the core's namespace, so the order of the script tags does
 * not matter.
 *
 * @param script - The script tag, `document.currentScript` while the file runs.
 * @returns A function that stops it again, for tests.
 */
export function boot(script: HTMLOrSVGScriptElement | null): () => void {
  const page = window as unknown as Page
  // A second copy would send every report twice.
  if (page[loaded]) {
    warn('already loaded; ignoring this copy')
    return () => {}
  }
  page[loaded] = true
  // The attribute is read now: document.currentScript is null once the
  // file has run. It holds one or more G- IDs separated by spaces. It is
  // read with getAttribute(), not from the dataset, which gives
  // Object.prototype's property for a name the tag does not have, so that a
  // prototype pollution bug elsewhere on the page could choose the IDs.
  const ids = script?.getAttribute('data-measurement-id')?.split(/\s+/).filter(Boolean)
  const send = createSender(ids)
  let ignored = false
  const hear = (event: Event) => {
    try {
      send(gtagEvent((event as CustomEvent<Report>).detail))
    } catch {
      // Any script can dispatch these events. One without a report is not
      // sent, and raises nothing in the page.
      if (!ignored) warn(`ignored a ${event.type} event without a report`)
      ignored = true
    }
  }
  const controller = new AbortController()
  const { signal } = controller
  document.addEventListener('kntnt-engagement-metrics:milestone', hear, { signal })
  document.addEventListener('kntnt-engagement-metrics:summary', hear, { signal })
  return () => controller.abort()
}
