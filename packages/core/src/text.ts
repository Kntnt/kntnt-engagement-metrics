import type { ClockText } from './clock.js'
import { callDocument, callElement, fromDocument } from './dom.js'
import { countLetters } from './letters.js'
import type { Config } from './types.js'
import { warn } from './warn.js'

/** A text element with its letters, cached geometry and credit. */
export interface Text extends ClockText {
  readonly node: Element
  /**
   * The element's parts: each element inside it, itself included, that holds
   * its text directly, with the letters of that text. Parts that match
   * `exclude` are left out. The geometry batch adds up the rendered share
   * of each, which leaves out what is clipped away.
   */
  readonly parts: ReadonlyMap<Element, number>
  /**
   * The elements around it that clip it sideways, as of the latest
   * measurement, inside which the covered-text check finds the part of its
   * box that shows (ADR-0016).
   */
  clips: readonly Element[]
}

/** The text root and the text in it, in document order. */
export interface FoundText {
  readonly root: Element
  readonly texts: Text[]
}

/**
 * Finds the text root and the text in it (`docs/algorithm.md`, *Start*,
 * steps 1–4), and counts the letters of each part of each element once.
 *
 * Elements of height 0, or whose letters are none of them rendered, such as
 * closed accordions, are kept: they never overlap the zone until they open,
 * and the size observer notices when they do. The geometry batch counts
 * their rendered letters, and gives text without any its height of 0.
 *
 * @param config - The settings, of which `root`, `text` and `exclude` are used.
 * @returns No text, with one warning, if a selector is invalid or nothing
 *   with letters is found.
 */
export function findText({ root, text, exclude }: Config): FoundText {
  const body = fromDocument('body')
  let scope: Element = body
  const texts: Text[] = []
  const find = (selector: string) => callDocument('querySelector', selector)
  try {
    // Every selector is user-supplied, and an invalid one must not throw
    // into the page, although config validation should have caught it.
    scope = root ? (find(root) ?? missing(body)) : (find('article') ?? find('main') ?? body)
    const leftOut = excludedIn(scope, exclude)
    let outer: Element | undefined
    // The root, and a text element, may be a form, whose fields can shadow
    // its methods (see dom.ts).
    for (const node of callElement(scope, 'querySelectorAll', text)) {
      if (leftOut(node)) continue
      // In document order, an element nested in a kept one comes right after
      // it or after its other descendants, so only the last kept element
      // needs checking. The outer element counts the inner one's letters.
      if (outer && callElement(outer, 'contains', node)) continue
      // Also an element without letters is kept as the outer one: the parts
      // of an element inside it are some of its own, so they have none
      // either. Walked again at every level, text nested deep without
      // letters, such as quotes in a comment, would take time that grows
      // with the cube of its depth.
      outer = node
      const found = textOf(node, leftOut)
      if (found) texts.push(found)
    }
  } catch {
    warn('invalid selector; measuring nothing')
    return { root: scope, texts: [] }
  }
  if (!texts.length) warn('no text found; measuring nothing')
  return { root: scope, texts }
}

/**
 * A text element with the letters of its parts counted, uncredited and not
 * yet measured, or nothing if it has no letters, as when `exclude` takes
 * out all its parts.
 */
function textOf(node: Element, leftOut: (element: Element) => boolean): Text | undefined {
  const parts = partsOf(node, leftOut)
  let allLetters = 0
  for (const letters of parts.values()) allLetters += letters
  if (!allLetters) return
  return {
    node,
    parts,
    allLetters,
    letters: 0,
    waiting: 0,
    top: 0,
    height: 0,
    clips: [],
    credited: [],
    available: [],
  }
}

/**
 * The parts of a text element: each element that holds some of its text
 * directly, with the letters of that text. A part that matches `exclude`, or
 * lies inside an element in the text root that does, is left out
 * (ADR-0016), as a text element would be. Parts are kept by the element
 * that holds the text rather than by the text node, because rendering is
 * decided by elements.
 */
function partsOf(node: Element, leftOut: (element: Element) => boolean): Map<Element, number> {
  const parts = new Map<Element, number>()
  const walker = callDocument('createTreeWalker', node, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const { parentElement: part, nodeValue } = walker.currentNode
    if (!part || leftOut(part)) continue
    const letters = countLetters(nodeValue ?? '')
    if (letters) parts.set(part, (parts.get(part) ?? 0) + letters)
  }
  return parts
}

/**
 * Whether `exclude` leaves out an element: when the element, or one between
 * it and the text root, matches it. Like `text`, it is matched inside the
 * root (ADR-0016). A form or a table around the root, as when ASP.NET Web
 * Forms puts the whole page in a form or an old site lays it out in a table,
 * would otherwise leave out all the text, and so would the root itself,
 * which a site may have pointed at a form. querySelectorAll() on the root
 * gives the matches inside it, never the root itself nor what lies around
 * it, though it matches them in the whole page's context, as closest() does.
 *
 * The selector is matched once per scan. Matched for each text element and
 * each part, a slow selector, as with `:has()`, would make finding the text
 * grow with the square of the page, and one nested on purpose could hold
 * the page for seconds. The walk up to the root goes through a tree walker,
 * which ends at the root.
 *
 * @param root - The text root.
 * @param exclude - The selector, of which the empty string leaves out nothing.
 * @returns The test, for text elements and their parts alike.
 */
function excludedIn(root: Element, exclude: string): (element: Element) => boolean {
  const matches = new Set<Node>(exclude ? callElement(root, 'querySelectorAll', exclude) : [])
  const walker = callDocument('createTreeWalker', root, NodeFilter.SHOW_ELEMENT)
  return (element) => {
    walker.currentNode = element
    // parentNode() ends at the root, which is never among the matches.
    for (let node: Node | null = element; node; node = walker.parentNode()) {
      if (matches.has(node)) return true
    }
    return false
  }
}

/**
 * The body, with a warning that the configured root matched nothing. The
 * warning names the setting, not its value: a value from a CMS setting could
 * otherwise print lines of its own in the console, under the library's name.
 */
function missing(body: HTMLElement): HTMLElement {
  warn('root not found; using the body')
  return body
}
