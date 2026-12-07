// The add-on reads the document through Document.prototype, never through
// the document itself: a name in the page, such as a form or an image named
// currentScript or addEventListener, shadows the document's own property.
// Each property is looked up when it is read, not once at load, so that
// what the page puts on the prototype later, such as a wrapper, still runs.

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
): void =>
  Reflect.apply(Reflect.get(Document.prototype, 'addEventListener', document), document, [
    type,
    handler,
    options,
  ])

/**
 * The script tag that is running, if it is one. Read through the prototype,
 * for a form or an image named currentScript would take its place, with
 * data- attributes of its own.
 *
 * @returns The tag while a classic script runs, else null.
 */
export function ownScript(): HTMLScriptElement | null {
  const script = Reflect.get(Document.prototype, 'currentScript', document)
  return script instanceof HTMLScriptElement ? script : null
}
