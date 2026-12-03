import type { Text } from './text.js'

/** The window's place on the page, as of the latest measurement or scroll. */
export interface View {
  scrollY: number
  windowHeight: number
  maxScroll: number
}

/**
 * Measures every text element in one batch of layout reads, and caches the
 * positions in document coordinates on the elements themselves.
 *
 * This and the covered-text check are the only places that read layout.
 * Everything else, including the scroll handler and the timer, does
 * arithmetic on these cached values, so the core never forces a layout.
 * Reading everything before anything is written keeps the batch to one layout.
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
    text.top = rect.top + scrollY
    // Text that is not rendered, such as text in a closed <details>, still
    // has a box in Chromium, on top of the text after it. Measured as it is,
    // it could earn credit unseen, and the covered-text check would find the
    // visible text there and mark that strip covered for all text. At height
    // 0 it is out of the zone until it opens, which the size observer sees.
    text.height = text.node.checkVisibility() ? rect.height : 0
    text.centerX = rect.left + rect.width / 2
  }
  return {
    scrollY,
    windowHeight,
    maxScroll: Math.max(0, document.documentElement.scrollHeight - windowHeight),
  }
}
