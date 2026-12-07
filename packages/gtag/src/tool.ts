import type { GtagEvent } from './send.js'
import { warn } from './warn.js'

/** A function that takes gtag commands, such as `('event', name, params)`. */
type Gtag = (...command: unknown[]) => void

/**
 * What the add-on reads from `window`, as Google's scripts leave it. Only
 * `gtag` and `dataLayer` are documented; the rest is Google's internal
 * state, so every step of reading it is checked.
 */
interface Page {
  readonly gtag?: unknown
  readonly google_tag_data?: unknown
  readonly google_tag_manager?: unknown
  readonly [layer: string]: unknown
}

/**
 * Whether `value` is an object whose properties can be read, which Google's
 * globals, the options and a report's detail may or may not be.
 */
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * The property `key` of `value`, if it is the object's own. The options,
 * every global and every step into Google's state are read so. `window` and
 * every object inherit from Object.prototype what they lack, and a
 * prototype pollution bug elsewhere on the page can put plain values there,
 * from a URL or from JSON: measurement IDs, Google's globals where its tag
 * has not set them, or a step inside them, any of which would choose where
 * the events go. A browser without Object.hasOwn, which the core never
 * measures in, gets nothing and raises nothing (ADR-0005).
 */
export const own = (value: unknown, key: string): unknown =>
  isObject(value) && Object.hasOwn?.(value, key) ? value[key] : undefined

/** Whether `value` is an array that can be pushed to, as a data layer is. */
const isLayer = (value: unknown): value is unknown[] =>
  Array.isArray(value) && typeof value.push === 'function'

/**
 * The name of the data layer: `dataLayer`, unless Tag Manager reads exactly
 * one other. A site may rename it, and Tag Manager then keeps the layer's
 * state, with its `subscribers`, under the new name in
 * `google_tag_manager`, beside the containers.
 */
function layerName(page: Page): string {
  const manager = own(page, 'google_tag_manager')
  if (!isObject(manager)) return 'dataLayer'
  const names = Object.keys(manager).filter((key) => {
    const state = manager[key]
    return isObject(state) && Object.hasOwn?.(state, 'subscribers')
  })
  return names.length === 1 && names[0] ? names[0] : 'dataLayer'
}

/**
 * The function to send with: the page's `gtag`, or else a push to the data
 * layer as Google's snippet's own `gtag` makes it.
 */
function gtagOf(page: Page): Gtag | undefined {
  // The page's own gtag first, because a plugin may have replaced it, as
  // MonsterInsights does with a no-op for visitors it excludes.
  const gtag = own(page, 'gtag')
  if (typeof gtag === 'function') return gtag as Gtag
  const layer = own(page, layerName(page))
  if (!isLayer(layer)) return undefined
  // An arguments object, not an array: gtag.js reads only the former as a
  // command, which is why Google's snippet pushes `arguments`.
  return function () {
    // biome-ignore lint/complexity/noArguments: gtag.js needs an arguments object.
    layer.push(arguments)
  } as Gtag
}

/** Whether `id` is a GA4 measurement ID, as opposed to a Tag Manager or Ads ID. */
const isMeasurementId = (id: unknown): id is string => typeof id === 'string' && /^G-/.test(id)

/**
 * The GA4 measurement IDs loaded on the page, each once. Google's tag
 * registers each container it loads in `google_tag_data.tidr.container`,
 * with the IDs it sends to as `destinations`, and keeps the state of each
 * ID it has loaded under that ID in `google_tag_manager`.
 */
function loadedIds(page: Page): string[] {
  const containers = own(own(own(page, 'google_tag_data'), 'tidr'), 'container')
  const ids: string[] = []
  if (isObject(containers)) {
    for (const container of Object.values(containers)) {
      const destinations = own(container, 'destinations')
      // Only the list's own items: filter() reads a hole's index through
      // the prototype chain, where a prototype pollution bug could have put
      // an ID.
      if (Array.isArray(destinations)) {
        ids.push(
          ...destinations.filter(
            (id, index) => Object.hasOwn?.(destinations, index) && isMeasurementId(id),
          ),
        )
      }
    }
  }
  const manager = own(page, 'google_tag_manager')
  if (isObject(manager)) ids.push(...Object.keys(manager).filter(isMeasurementId))
  return [...new Set(ids)]
}

/**
 * Creates the function that sends events to GA4 for one registration. Each
 * send uses whatever is on the page at that moment, because GA may load
 * late (ADR-0011). A problem is logged once per registration, not on every
 * event, and nothing is ever thrown into the page.
 *
 * @param measurementIds - IDs to send to, as given. Without any, the IDs loaded on the page.
 * @returns A function that sends one event.
 */
export function createSender(measurementIds: readonly string[] = []): (event: GtagEvent) => void {
  const warned = new Set<string>()
  const once = (problem: string, ...details: unknown[]) => {
    if (!warned.has(problem)) warn(problem, ...details)
    warned.add(problem)
  }
  // Checked, because a call from plain JavaScript may pass one ID as a
  // string, whose letters would each become an ID. Only the list's own
  // items are copied, once, and the copy is what is checked and sent to.
  // A hole, as in ['G-A', , 'G-B'], is then undefined, which fails the
  // check: every() would skip it and send_to would hold undefined, and a
  // spread would read its index from a prototype, where a script or a
  // prototype pollution bug could have put an ID the site never gave.
  const copy = Array.isArray(measurementIds)
    ? Array.from({ length: measurementIds.length }, (_, index) => own(measurementIds, `${index}`))
    : undefined
  const valid = !!copy?.every((id) => typeof id === 'string')
  const configured = valid ? (copy as string[]) : []
  if (!valid) warn('measurementIds must be a list of strings; using the IDs on the page instead')
  return (event) => {
    try {
      const page = window as unknown as Page
      const gtag = gtagOf(page)
      // The tool is never loaded or set up here (ADR-0011): a site may hold
      // GA back until the visitor consents.
      if (!gtag) return once('GA4 is not on the page (no gtag and no data layer); not sent')
      // Under Tag Manager, and since November 2026 under Google's own
      // snippet too, an event without send_to is dropped. The IDs found are
      // those already loaded, never others: an ID that is not on the page
      // would make Google load GA itself, past a site that holds GA back
      // until consent. Without any, the event reaches every ID with an
      // in-page config command.
      const ids = configured.length > 0 ? [...configured] : loadedIds(page)
      const params = ids.length > 0 ? { ...event.params, send_to: ids } : event.params
      gtag('event', event.name, params)
    } catch (error) {
      // Logged as it is: quoting something that is not a string, such as a
      // Symbol, would throw here, into the page.
      once('sending to GA4 failed:', error)
    }
  }
}
