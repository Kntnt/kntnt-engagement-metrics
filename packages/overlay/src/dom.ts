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
  const node = Object.assign(document.createElement(tag), properties)
  node.append(...children)
  return node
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
