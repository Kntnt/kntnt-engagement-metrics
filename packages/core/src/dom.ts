// The core reads the document, and every element that the page's content
// can make a form, through the prototypes that define them, never through
// the object itself. A name in the page can shadow any property of the
// document, as an image named hasFocus shadows document.hasFocus, and any
// property of a form, as a field named parentElement shadows that of the
// form around it. The text can lie inside a form, as ASP.NET Web Forms
// puts a whole page in one, and the covered-text check can hit one. Each
// property is looked up when it is read, not once at load, so that what the
// page puts on a prototype later, such as a wrapper, still runs.

/** The functions among a type's properties. */
type Method<T> = Extract<T, (...args: never[]) => unknown>

/**
 * A property of the document, as `Document.prototype` defines it.
 *
 * @param key - The property, such as `visibilityState` or `body`.
 * @returns Its value for the document.
 */
export const fromDocument = <K extends keyof Document>(key: K): Document[K] =>
  Reflect.get(Document.prototype, key, document)

/**
 * Calls a method of the document, as `Document.prototype` defines it.
 *
 * @param key - The method, such as `hasFocus` or `addEventListener`.
 * @param args - Its arguments.
 * @returns What it returns.
 */
export const callDocument = <K extends keyof Document>(
  key: K,
  ...args: Parameters<Method<Document[K]>>
): ReturnType<Method<Document[K]>> =>
  Reflect.apply(fromDocument(key) as Method<Document[K]>, document, args)

/**
 * A property of an element, as `Element.prototype` defines it.
 *
 * @param node - The element, which may be a form.
 * @param key - The property, such as `parentElement` or `clientHeight`.
 * @returns Its value for the element.
 */
export const fromElement = <K extends keyof Element>(node: Element, key: K): Element[K] =>
  Reflect.get(Element.prototype, key, node)

/**
 * Calls a method of an element, as `Element.prototype` defines it.
 *
 * @param node - The element, which may be a form.
 * @param key - The method, such as `contains` or `getBoundingClientRect`.
 * @param args - Its arguments.
 * @returns What it returns.
 */
export const callElement = <K extends keyof Element>(
  node: Element,
  key: K,
  ...args: Parameters<Method<Element[K]>>
): ReturnType<Method<Element[K]>> =>
  Reflect.apply(fromElement(node, key) as Method<Element[K]>, node, args)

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
  return fromDocument('currentScript')
}
