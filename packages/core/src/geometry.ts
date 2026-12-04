import { setLetters } from './clock.js'
import type { Text } from './text.js'
import type { Strip } from './zone.js'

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
  // The clips found so far in this batch, shared by the text inside them.
  const clips = new Map<Element, Strip>()
  for (const text of texts) {
    const rect = text.node.getBoundingClientRect()
    // The box cut to the clips of the elements around it (ADR-0016), so that
    // the zone, the covered-text check and scroll depth see only the part
    // of it that is rendered.
    const [top, height] = cut(rect.top, rect.height, clipOf(text.node.parentElement, clips))
    // The letters were counted once per part when the text was found, so
    // only how much of each part is rendered is decided again. An element
    // with no height counts as not rendered (ADR-0016): the visitor cannot
    // see text folded to nothing, and with no height it is never in the
    // zone, so it could never be credited and would hold the reading ratio
    // below 1.
    let letters = 0
    if (height)
      for (const [part, count] of text.parts) letters += count * renderedShare(part, clips)
    // Whole letters, as the parts were counted in. A share that layout
    // leaves a hair off 1, or that moves by a fraction of a pixel between
    // measurements, then changes neither the element's letters nor where
    // setLetters() places its credit.
    letters = Math.round(letters)
    setLetters(text, letters)
    text.top = top + scrollY
    // Text that is not rendered, such as text in a closed <details>, still
    // has a box in Chromium, on top of the text after it. Measured as it is,
    // it could earn credit unseen, and the covered-text check would find the
    // visible text there and mark that strip covered for all text. At height
    // 0 it is out of the zone until it opens, which the size observer sees.
    text.height = letters ? height : 0
    text.centerX = rect.left + rect.width / 2
  }
  return {
    scrollY,
    windowHeight,
    maxScroll: Math.max(0, document.documentElement.scrollHeight - windowHeight),
  }
}

/**
 * The share of the text held directly by a part that is rendered (ADR-0016).
 * Text that has no box, or is in content that is skipped, is not rendered.
 * Text under `visibility: hidden` or `opacity: 0` is. Of rendered text,
 * what the clips of the elements around it cut away counts as not rendered,
 * and letters are spread evenly over the text's height.
 *
 * `checkVisibility()` is false for an element without a box, such as one
 * under `display: none` or `hidden`, `<noscript>`, `<style>` and `<script>`,
 * and for one inside skipped content. It is wrong about the text in three
 * cases, which are put right here.
 *
 * @param part - An element that holds some of a text element's text directly.
 * @param clips - The clips found so far in this batch, which this adds to.
 * @returns From 0, for text that is not rendered or clipped away, to 1, for
 *   text that no clip cuts.
 */
function renderedShare(part: Element, clips: Map<Element, Strip>): number {
  // An element with display: contents has no box of its own, but its text is
  // rendered in its parent's: the holder of the text.
  let holder: Element | null = part
  while (holder && !holder.checkVisibility()) {
    if (getComputedStyle(holder).display !== 'contents') return 0
    holder = holder.parentElement
  }
  // A closed <details> skips its content, all but its <summary>.
  if (!holder || holder.matches('details:not([open])')) return 0
  // An element under content-visibility: hidden, as hidden="until-found" is
  // in Chromium, has a box, but its content is skipped, also the text
  // directly in it.
  const style = getComputedStyle(holder)
  if (style.contentVisibility === 'hidden') return 0
  let { top, height } = holder.getBoundingClientRect()
  let [from, to] = clipOf(holder.parentElement, clips)
  // A holder whose own clip cuts its text, as its own -webkit-line-clamp or
  // max-height does, lays the text out from the top of its padding box, as
  // it is scrolled, over its scroll height, and cuts it to the padding box.
  // Its own clip is left out when its text fits, so that its borders cut
  // nothing. A holder that does not clip is measured by its box, also when
  // something in it, such as a float, runs on below it.
  if (clipsOwn(style) && holder.scrollHeight > holder.clientHeight) {
    const inner = top + holder.clientTop
    from = Math.max(from, inner)
    to = Math.min(to, inner + holder.clientHeight)
    top = inner - holder.scrollTop
    height = holder.scrollHeight
  }
  return height ? cut(top, height, [from, to])[1] / height : 1
}

/** No clip: the whole page. */
const unclipped: Strip = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]

/**
 * The band of the window, in window coordinates, that the clips of `node`
 * and every element around it leave rendered (ADR-0016). An element clips
 * its content from top to bottom to its padding box when its `overflow-y`
 * is not `visible`. `overflow-x: hidden` alone makes `overflow-y` compute to
 * `auto`, so such an element clips too, though usually nothing. Only clips
 * from top to bottom count: text clipped sideways, as in a carousel, counts.
 *
 * A box that scrolls on its own clips to where it is scrolled when the
 * geometry is measured. Scrolling inside it is not followed.
 *
 * @param node - The element, or null above the document.
 * @param clips - The clips found so far in this batch, which this adds to:
 *   the elements around the text are shared by much of it.
 * @returns `[top, bottom]`, which holds nothing if `top` is not above `bottom`.
 */
function clipOf(node: Element | null, clips: Map<Element, Strip>): Strip {
  // The overflow of <body> and <html> usually applies to the window, as
  // when a page locks scrolling under a dialog.
  if (!node || node === document.body || node === document.documentElement) return unclipped
  let clip = clips.get(node)
  if (clip) return clip
  clip = clipOf(node.parentElement, clips)
  const style = getComputedStyle(node)
  if (clipsOwn(style)) {
    // In fractions of a pixel, as the boxes inside it are measured, so that
    // a clip around text that fits cuts none of it.
    const { top, height } = node.getBoundingClientRect()
    clip = [
      Math.max(clip[0], top + Number.parseFloat(style.borderTopWidth)),
      Math.min(clip[1], top + height - Number.parseFloat(style.borderBottomWidth)),
    ]
  }
  clips.set(node, clip)
  return clip
}

/**
 * Whether an element clips its content from top to bottom. Overflow applies
 * only to an element with a box of its own that is not inline. One with
 * display: contents has no box, and its rect is empty, which would clip
 * away everything inside it.
 *
 * @param style - The element's computed style.
 */
const clipsOwn = ({ overflowY, display }: CSSStyleDeclaration): boolean =>
  overflowY !== 'visible' && display !== 'contents' && display !== 'inline'

/**
 * The part of a span inside a clip.
 *
 * @param top - The span's top, in window coordinates.
 * @param height - The span's height.
 * @param clip - The clip, `[top, bottom]` in window coordinates.
 * @returns The top and height of what is left, of height 0 if nothing is.
 *   A span that the clip does not cut keeps its height exactly.
 */
function cut(top: number, height: number, [from, to]: Strip): [top: number, height: number] {
  const start = Math.max(top, from)
  return [start, Math.max(0, Math.min(height - (start - top), to - start))]
}
