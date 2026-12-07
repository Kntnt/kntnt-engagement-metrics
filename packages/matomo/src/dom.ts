// The add-on reads the document through Document.prototype, never through
// the document itself: a name in the page, such as a form or an image named
// title or addEventListener, shadows the document's own property. Each
// property is looked up when it is read, not once at load, so that what the
// page puts on the prototype later, such as a wrapper, still runs.

/**
 * A property of the document, as `Document.prototype` defines it.
 *
 * @param key - The property, such as `title` or `visibilityState`.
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
