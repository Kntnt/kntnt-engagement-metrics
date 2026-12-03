import type { ClockText } from './clock.js'
import { countLetters } from './letters.js'
import type { Config } from './types.js'
import { warn } from './warn.js'

/** A text element with its letters, cached geometry and credit. */
export interface Text extends ClockText {
  readonly node: Element
  /** The horizontal centre in window coordinates, for the covered-text check. */
  centerX: number
}

/** The text root and the text in it, in document order. */
export interface FoundText {
  readonly root: Element
  readonly texts: Text[]
}

/**
 * Finds the text root and the text in it (`docs/algorithm.md`, *Start*,
 * steps 1–4), and counts the letters of each element once.
 *
 * Elements of height 0, or that are not rendered, such as closed
 * accordions, are kept: they never overlap the zone until they open, and
 * the size observer notices when they do. The geometry batch gives text
 * that is not rendered its height of 0.
 *
 * @param config - The settings, of which `root`, `text` and `exclude` are used.
 * @returns No text, with one warning, if a selector is invalid or nothing
 *   with letters is found.
 */
export function findText({ root, text, exclude }: Config): FoundText {
  const body = document.body
  let scope: Element = body
  const texts: Text[] = []
  try {
    // Every selector is user-supplied, and an invalid one must not throw
    // into the page, although config validation should have caught it.
    scope = root
      ? (document.querySelector(root) ?? missing(root, body))
      : (document.querySelector('article') ?? document.querySelector('main') ?? body)
    let outer: Element | undefined
    for (const node of scope.querySelectorAll(text)) {
      if (exclude && node.closest(exclude)) continue
      // In document order, an element nested in a kept one comes right after
      // it or after its other descendants, so only the last kept element
      // needs checking. The outer element counts the inner one's letters.
      if (outer?.contains(node)) continue
      const letters = countLetters(node.textContent ?? '')
      if (!letters) continue
      outer = node
      texts.push({ node, letters, top: 0, height: 0, centerX: 0, credited: [], available: [] })
    }
  } catch {
    warn('invalid selector; measuring nothing')
    return { root: scope, texts: [] }
  }
  if (!texts.length) warn('no text found; measuring nothing')
  return { root: scope, texts }
}

/** The body, with a warning that the configured root matched nothing. */
function missing(root: string, body: HTMLElement): HTMLElement {
  warn(`root ${root} not found; using the body`)
  return body
}
