import { setLetters } from './clock.js'
import type { Text } from './text.js'
import type { Frame, Strip, View } from './zone.js'

/**
 * The window's place on the page, as of the latest measurement or scroll,
 * with the page's frame as the element it is, whose size is watched too.
 */
export interface Measured extends View {
  frame?: (Frame & { readonly node: Element }) | undefined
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
 * @returns The window's place on the page, and the page's frame, as of this
 *   measurement.
 */
export function measure(texts: Text[]): Measured {
  const scrollY = window.scrollY
  // Read again on every measurement: on phones the window's height changes
  // when the address bar shows or hides.
  const windowHeight = window.innerHeight
  // The band that the clips leave inside each element looked at so far in
  // this batch, shared by the text inside it.
  const clips = new Map<Element, Strip>()
  // The page's frame clips nothing (ADR-0016). clipAround() stops at its
  // band, so the elements around it clip nothing either, while folds inside
  // it still clip.
  const node = frame(texts, windowHeight)
  if (node) clips.set(node, unclipped)
  for (const text of texts) {
    const rect = text.node.getBoundingClientRect()
    // The box cut to the clips of the elements around it (ADR-0016), so that
    // the zone, the covered-text check and scroll depth see only the part
    // of it that is rendered.
    const [top, height] = cut(rect.top, rect.height, clipAround(text.node, clips))
    // The letters were counted once per part when the text was found, so
    // only how much of each part is rendered is decided again. An element
    // whose cut box is too low to be read, which cut() leaves no height,
    // counts as not rendered (ADR-0016). With no height it is never in the
    // zone, and the covered-text check cannot hit a box of 1 px, so its
    // letters could never be credited and would hold the reading ratio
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
    frame: node && frameBox(node, scrollY),
  }
}

/**
 * The part of the window in which the page's frame shows its content, which
 * the reading zone is cut to (ADR-0016): its padding box, less a scrollbar
 * along its bottom. A fixed frame keeps its place in the window as the page
 * scrolls, so its box is kept in window coordinates. Any other moves with
 * the page, like its text, so its box is kept in document coordinates.
 *
 * @param node - The page's frame.
 * @param scrollY - The scroll position the geometry is read at.
 * @returns The frame and its box.
 */
function frameBox(node: Element, scrollY: number): Frame & { node: Element } {
  const fixed = getComputedStyle(node).position === 'fixed'
  const top = node.getBoundingClientRect().top + node.clientTop + (fixed ? 0 : scrollY)
  return { node, fixed, top, bottom: top + node.clientHeight }
}

/**
 * The page's frame (ADR-0016): the innermost element around all the text
 * that scrolls on its own, its content higher than its box, or is fixed, as
 * in an app shell or a smooth-scroll wrapper, and is at least half the window
 * high. Like <body> and <html>, it stands in for the window, and no text
 * follows it to be covered by its clip. Cut to its view, only the text in
 * view at the latest measurement would count, for the core follows only the
 * window's scroll. A frame is about as high as the window, less a header or
 * a footer outside it. A smaller box around all the text, such as a fold or
 * a small box around the page's only text, clips like any other, or its text
 * would count unseen and lie over the page as covered strips. So does a
 * wrapper whose overflow-y is auto but which never scrolls.
 *
 * @param texts - The text, in document order. Only the elements from the one
 *   around both the first and the last text upwards hold all of it, so only
 *   their styles are read.
 * @param windowHeight - The window's height, in pixels.
 * @returns The frame, or nothing if the page has none.
 */
function frame(texts: Text[], windowHeight: number): Element | undefined {
  const last = texts.at(-1)?.node ?? null
  for (let node = texts[0]?.node.parentElement; node; node = node.parentElement) {
    if (!node.contains(last)) continue
    const style = getComputedStyle(node)
    // Fixed, or with overflow-y auto or scroll and content higher than its
    // box, which is read only then. overflow-x: hidden alone, or a
    // clearfix's overflow: auto, makes overflow-y compute to auto in a
    // wrapper that never scrolls, and taken for the frame, such a wrapper
    // would turn off a fold around it.
    if (
      (style.position === 'fixed' ||
        (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight)) &&
      node.clientHeight >= windowHeight / 2
    )
      return node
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
 * @param clips - The band inside each element looked at so far in this
 *   batch, which this adds to.
 * @returns From 0, for text that is not rendered, clipped away or, where
 *   anything clips, shown over at most 1 px, to 1, for text that no clip cuts
 *   or that a clip cuts by less than half a line.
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
  // What the clips of the elements around the holder leave of the window.
  let clip = clipAround(holder, clips)
  let own = clipsOwn(style)
  if (own) {
    // A holder's own clip cuts its text only when the text does not fit, as
    // under its own -webkit-line-clamp or max-height. It is left out when
    // the text fits, so that the holder's borders cut nothing.
    own = holder.scrollHeight > holder.clientHeight
  } else {
    // The band inside a holder that does not clip is the band around it.
    // Kept here, it saves clipAround() from reading the holder's style
    // again for the parts inside the holder.
    clips.set(holder, clip)
  }
  // Nothing clips most text. All of it is rendered then, wherever its box
  // is, so the box is not read.
  if (clip === unclipped && !own) return 1
  let { top, height } = holder.getBoundingClientRect()
  // A holder whose own clip cuts its text lays the text out from the top of
  // its padding box, as it is scrolled, over its scroll height, and cuts it
  // to the padding box. A holder that does not clip is measured by its box,
  // also when something in it, such as a float, runs on below it.
  if (own) {
    // The top of the padding box, which the text is cut to.
    top += holder.clientTop
    clip = [Math.max(clip[0], top), Math.min(clip[1], top + holder.clientHeight)]
    // The top of the text, above that by what is scrolled away.
    top -= holder.scrollTop
    height = holder.scrollHeight
  }
  // The share of the text that the clips show, with letters spread evenly
  // over its height. Text shown too low to be read, which cut() leaves no
  // height, is not rendered, as in measure(): the share that the pixel of
  // text for screen readers only leaves of a long text would round to a
  // letter. Text with no height of its own has nothing to cut, and counts.
  const shown = cut(top, height, clip)[1]
  // A clip that cuts away less than half a line cuts nothing. With a tight
  // line height the glyphs run past the line box, and Chromium counts them
  // in the scroll height and makes an inline box taller than its line, so a
  // heading that clips its own text would lose letters to its own glyphs.
  // A hidden line is about a font size high, and that overhang is less than
  // half of it. The font size is read only when the clips cut, for a clip
  // that cuts nothing, such as a clearfix's, is common.
  return shown < height && (!shown || height - shown >= Number.parseFloat(style.fontSize) / 2)
    ? shown / height
    : 1
}

/**
 * No clip: the whole page. Where no element clips, the band is this strip
 * itself, so comparing with it tells whether anything clips.
 */
const unclipped: Strip = [-Infinity, Infinity]

/**
 * The band of the window, in window coordinates, that the clips of the
 * elements around `inner` leave rendered (ADR-0016): its parent's and that
 * of every element around the parent, but not its own. An element clips
 * its content from top to bottom to its padding box when its `overflow-y`
 * is not `visible`. `overflow-x: hidden` alone makes `overflow-y` compute to
 * `auto`, so such an element clips too, though usually nothing. Only clips
 * from top to bottom count: text clipped sideways, as in a carousel, counts.
 *
 * A box that scrolls on its own clips to where it is scrolled when the
 * geometry is measured. Scrolling inside it is not followed. A box around all
 * the text that scrolls on its own, its content higher than it, or is fixed,
 * and is at least half the window high, is the page's frame, which measure()
 * makes clip nothing before any text is measured.
 *
 * @param inner - The element inside the clips: a text element, the holder
 *   of a part's text, or an element around one of them.
 * @param clips - The band inside each element looked at so far in this
 *   batch, which this adds to: the elements around the text are shared by
 *   much of it.
 * @returns `[top, bottom]`, which holds nothing if `top` is not above
 *   `bottom`. It is `unclipped` itself if no element clips.
 */
function clipAround(inner: Element, clips: Map<Element, Strip>): Strip {
  const node = inner.parentElement
  // The overflow of <body> and <html> usually applies to the window, as
  // when a page locks scrolling under a dialog.
  if (!node || node === document.body || node === document.documentElement) return unclipped
  let clip = clips.get(node)
  if (clip) return clip
  clip = clipAround(node, clips)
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
 * @param style - The element's computed style. Its display is read only if
 *   its overflow-y is not visible, which is seldom: every property read
 *   from a computed style costs.
 * @returns Whether the element clips.
 */
const clipsOwn = (style: CSSStyleDeclaration): boolean =>
  style.overflowY !== 'visible' && style.display !== 'contents' && style.display !== 'inline'

/**
 * The part of a span inside a clip, if it is high enough to be read.
 *
 * @param top - The span's top, in window coordinates.
 * @param height - The span's height.
 * @param clip - The clip, `[top, bottom]` in window coordinates.
 * @returns The top and height of what is left, of height 0 if that is too
 *   low to be read. A higher span that the clip does not cut keeps its
 *   height exactly.
 */
function cut(top: number, height: number, [from, to]: Strip): [top: number, height: number] {
  // The height in pixels of text that cannot be read (ADR-0016): text shown
  // over this or less, such as text folded to nothing, or clipped to the box
  // of 1 px that hides text for screen readers only, counts as not rendered.
  // Both a text element's box and the text of a part are cut here, so
  // neither needs to compare with it.
  const unreadable = 1
  const start = Math.max(top, from)
  const inside = Math.min(height - (start - top), to - start)
  return [start, inside > unreadable ? inside : 0]
}
