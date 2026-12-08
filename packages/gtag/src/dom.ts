// The add-on reads the document through Document.prototype, never through
// the document itself: a name in the page, such as a form or an image named
// currentScript or addEventListener, shadows the document's own property.
// Each property is looked up when it is read, not once at load, so that
// what the page puts on the prototype later, such as a wrapper, still runs.

/**
 * A property of the document, as `Document.prototype` defines it.
 *
 * @param key - The property, such as `visibilityState`.
 * @returns Its value for the document.
 */
export const fromDocument = <K extends keyof Document>(key: K): Document[K] =>
  Reflect.get(Document.prototype, key, document)

/**
 * Listens for an event on the document, through `Document.prototype`.
 *
 * @param type - The event's type.
 * @param handler - What each event calls.
 * @param options - As for `addEventListener`.
 */
export const listen = (
  type: string,
  handler: (event: Event) => void,
  options: AddEventListenerOptions,
): void => Reflect.apply(fromDocument('addEventListener'), document, [type, handler, options])

/**
 * The script tag that is running. Read through the prototype, for a form or
 * an image named currentScript would take its place, with data- attributes
 * of its own. The prototype's getter gives only the tag that runs, so it is
 * taken as it is: an HTML script, or a script inside inline SVG, which a
 * site may load the file with.
 *
 * @returns The tag while a classic script runs, else null.
 */
export function ownScript(): HTMLOrSVGScriptElement | null {
  return Reflect.get(Document.prototype, 'currentScript', document)
}
