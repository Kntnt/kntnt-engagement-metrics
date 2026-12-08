/**
 * Creates an element with its properties and children set. The overlay
 * builds all of its DOM this way, never with innerHTML, so that no text it
 * shows, such as the page's title, can be read as markup.
 *
 * @param tag - The element's tag name.
 * @param properties - Properties to set, such as `className` or `hidden`.
 * @param children - Nodes or text to append.
 * @returns The new element.
 */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(
    callDocument('createElement', tag) as HTMLElementTagNameMap[K],
    properties,
  )
  node.append(...children)
  return node
}

// The overlay reads the document through Document.prototype, and the boxes
// of the page's text through Element.prototype, never through the objects
// themselves. A name in the page can shadow any property of the document,
// as a form named createElement does, and a field any property of the form
// around it, and a text element can be a form. Each property is looked up
// when it is read, not once at load, so that what the page puts on a
// prototype later, such as a wrapper, still runs.

/** The functions among a type's properties. */
type Method<T> = Extract<T, (...args: never[]) => unknown>

/**
 * A property of the document, as `Document.prototype` defines it.
 *
 * @param key - The property, such as `readyState` or `title`.
 * @returns Its value for the document.
 */
export const fromDocument = <K extends keyof Document>(key: K): Document[K] =>
  Reflect.get(Document.prototype, key, document)

/**
 * Calls a method of the document, as `Document.prototype` defines it.
 *
 * @param key - The method, such as `createElement` or `addEventListener`.
 * @param args - Its arguments.
 * @returns What it returns.
 */
export const callDocument = <K extends keyof Document>(
  key: K,
  ...args: Parameters<Method<Document[K]>>
): ReturnType<Method<Document[K]>> =>
  Reflect.apply(fromDocument(key) as Method<Document[K]>, document, args)

/**
 * The box of an element of the page, as `Element.prototype` gives it.
 *
 * @param node - The element, which may be a form.
 * @returns Its rect in the window.
 */
export const boxOf = (node: Element): DOMRect =>
  Reflect.apply(Reflect.get(Element.prototype, 'getBoundingClientRect', node), node, [])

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

/**
 * Styles a shadow root with `css`, and nothing outside it. A constructable
 * stylesheet is used where the browser has one, because it needs no
 * `<style>` element, which a strict Content Security Policy may block.
 *
 * @param root - The shadow root to style.
 * @param css - The rules.
 */
export function adopt(root: ShadowRoot, css: string): void {
  // TypeScript's DOM types assume every browser has adoptedStyleSheets.
  if (!(root as Partial<ShadowRoot>).adoptedStyleSheets) {
    root.append(element('style', { textContent: css }))
    return
  }
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
}
