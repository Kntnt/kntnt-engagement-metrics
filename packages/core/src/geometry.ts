import { setLetters } from './clock.js'
import type { Text } from './text.js'

/** The window's place on the page, as of the latest measurement or scroll. */
export interface View {
  scrollY: number
  windowHeight: number
  maxScroll: number
}

/**
 * Measures every text element in one batch of layout reads, and caches the
 * positions in document coordinates on the elements themselves, together
 * with each element's rendered letters (ADR-0016).
 *
 * This and the covered-text check are the only places that read layout.
 * Everything else, including the scroll handler and the timer, does
 * arithmetic on these cached values, so the core never forces a layout.
 * Reading everything before anything is written keeps the batch to one layout.
 *
 * A part that is shown or hidden is noticed here, when its element changes
 * size. One that is shown or hidden without a change in size, such as one of
 * two tab panels of the same height, is noticed only at the next measurement.
 *
 * @param texts - The text, whose geometry is cached on it in place.
 * @returns The window's place on the page, as of this measurement.
 */
export function measure(texts: Text[]): View {
  const scrollY = window.scrollY
  // Read again on every measurement: on phones the window's height changes
  // when the address bar shows or hides.
  const windowHeight = window.innerHeight
  for (const text of texts) {
    const rect = text.node.getBoundingClientRect()
    // The letters were counted once per part when the text was found, so
    // only whether each part is rendered is decided again. An element with
    // no height counts as not rendered (ADR-0016): the visitor cannot see
    // text folded to nothing, and with no height it is never in the zone, so
    // it could never be credited and would hold the reading ratio below 1.
    let letters = 0
    if (rect.height) for (const [part, count] of text.parts) if (rendered(part)) letters += count
    setLetters(text, letters)
    text.top = rect.top + scrollY
    // Text that is not rendered, such as text in a closed <details>, still
    // has a box in Chromium, on top of the text after it. Measured as it is,
    // it could earn credit unseen, and the covered-text check would find the
    // visible text there and mark that strip covered for all text. At height
    // 0 it is out of the zone until it opens, which the size observer sees.
    text.height = letters ? rect.height : 0
    text.centerX = rect.left + rect.width / 2
  }
  return {
    scrollY,
    windowHeight,
    maxScroll: Math.max(0, document.documentElement.scrollHeight - windowHeight),
  }
}

/**
 * Whether the text held directly by a part is rendered (ADR-0016): it has a
 * box, and the content it is in is not skipped. Text under `visibility:
 * hidden` or `opacity: 0` is rendered.
 *
 * `checkVisibility()` is false for an element without a box, such as one
 * under `display: none` or `hidden`, `<noscript>`, `<style>` and `<script>`,
 * and for one inside skipped content. It is wrong about the text in three
 * cases, which are put right here.
 */
function rendered(part: Element | null): boolean {
  // An element with display: contents has no box of its own, but its text is
  // rendered in its parent's.
  while (part && !part.checkVisibility()) {
    if (getComputedStyle(part).display !== 'contents') return false
    part = part.parentElement
  }
  // An element under content-visibility: hidden, as hidden="until-found" is
  // in Chromium, has a box, but its content is skipped, also the text
  // directly in it. So is the content of a closed <details>, all but its
  // <summary>.
  return (
    !!part &&
    !part.matches('details:not([open])') &&
    getComputedStyle(part).contentVisibility !== 'hidden'
  )
}
