import { type Band, clipAround, clipsOwn, cut, unclipped } from './clip.js'
import { setLetters } from './clock.js'
import { pageTop, type Sight, sightOf } from './sight.js'
import type { Text } from './text.js'
import { type Frame, intersect, type Strip, type View } from './zone.js'

/** The page's frame as measured, with the element it is, whose size is watched too. */
export interface MeasuredFrame extends Frame {
  readonly node: Element
}

/**
 * The window's place on the page, as of the latest measurement or scroll,
 * with the page's frame as the element it is.
 */
export interface Measured extends View {
  frame?: MeasuredFrame | undefined
  /**
   * Each text element and part looked at, and whether it was in sight
   * (ADR-0016), which the intersection observer's reports are compared with.
   */
  readonly sights: ReadonlyMap<Element, Sight>
}

/** What one measurement shares between the boxes it looks at. */
interface Batch {
  /** The band inside each element looked at so far, shared by the text inside it. */
  readonly bands: Map<Element, Band>
  /** Whether each box looked at is in sight, and the space it is shown in. */
  readonly sights: Map<Element, Sight>
  /** `innerWidth`. */
  readonly width: number
  /** The top of the page, in window coordinates. */
  readonly top: number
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
 * Text that comes into sight sideways or leaves it is noticed by the
 * intersection observer, whose reports are compared with the sights noted
 * here.
 *
 * @param texts - The text, whose geometry is cached on it in place.
 * @returns The window's place on the page, the page's frame, and whether
 *   each box looked at was in sight, as of this measurement.
 */
export function measure(texts: Text[]): Measured {
  const scrollY = window.scrollY
  // Read again on every measurement: on phones the window's height changes
  // when the address bar shows or hides.
  const windowHeight = window.innerHeight
  const node = findFrame(texts, windowHeight)
  const frame = node && measureFrame(node, scrollY)
  const batch: Batch = {
    bands: new Map(),
    sights: new Map(),
    width: window.innerWidth,
    top: pageTop({ scrollY, frame }),
  }
  // The page's frame clips nothing (ADR-0016). clipAround() stops at its
  // band, so the elements around it clip nothing either, while folds inside
  // it still clip.
  if (node) batch.bands.set(node, unclipped)
  for (const text of texts) measureText(text, scrollY, batch)
  return {
    scrollY,
    windowHeight,
    maxScroll: Math.max(0, document.documentElement.scrollHeight - windowHeight),
    frame,
    sights: batch.sights,
  }
}

/**
 * Measures one text element, and caches its position, its height and its
 * rendered letters on it.
 *
 * @param text - The text element.
 * @param scrollY - The scroll position the geometry is read at.
 * @param batch - The measurement, whose bands and sights this adds to.
 */
function measureText(text: Text, scrollY: number, batch: Batch): void {
  const rect = text.node.getBoundingClientRect()
  const band = clipAround(text.node, batch.bands)
  // The box cut to the clips of the elements around it (ADR-0016), so that
  // the zone, the covered-text check and scroll depth see only the part
  // of it that is rendered.
  const [top, bottom] = cut([rect.top, rect.bottom], band.y)
  // An element whose cut box is too low to be read, which cut() leaves no
  // height, counts as not rendered (ADR-0016). With no height it is never in
  // the zone, and the covered-text check cannot hit a box of 1 px, so its
  // letters could never be credited and would hold the reading ratio below 1.
  const letters = bottom > top ? renderedLetters(text, rect, band, batch) : 0
  setLetters(text, letters)
  text.top = top + scrollY
  // Text that is not rendered, such as text in a closed <details>, still
  // has a box in Chromium, on top of the text after it. Measured as it is,
  // it could earn credit unseen, and the covered-text check would find the
  // visible text there and mark that strip covered for all text. At height
  // 0 it is out of the zone until it opens, which the size observer sees,
  // or until it comes into sight, which the intersection observer sees.
  text.height = letters ? bottom - top : 0
  // The covered-text check finds the part of the box that shows inside
  // these, when it runs.
  text.clips = band.by
}

/**
 * The letters of a text element's rendered parts that are in sight and that
 * no clip cuts away (ADR-0016). The letters were counted once per part when
 * the text was found, so only how much of each part is rendered is decided
 * again. A text element out of sight has none, and its parts are not looked
 * at.
 *
 * @param text - The text element.
 * @param rect - Its box, in window coordinates.
 * @param band - What the clips of the elements around it leave.
 * @param batch - The measurement, whose bands and sights this adds to.
 * @returns Whole letters, as the parts were counted in. A share that layout
 *   leaves a hair off 1, or that moves by a fraction of a pixel between
 *   measurements, then changes neither the element's letters nor where
 *   setLetters() places its credit.
 */
function renderedLetters(text: Text, rect: DOMRect, band: Band, batch: Batch): number {
  if (!recordSight(text.node, rect, band, batch)) return 0
  let letters = 0
  for (const [part, count] of text.parts) letters += count * renderedShare(part, batch)
  return Math.round(letters)
}

/**
 * Whether a box is in sight (ADR-0016), recorded in the batch for the
 * intersection observer, which tells when it comes into sight or leaves it
 * without any change in size.
 *
 * @param node - The element the box is recorded for: a text element or a part.
 * @param rect - The box, in window coordinates.
 * @param band - The band that the clips around the box leave.
 * @param batch - The measurement, whose sights this adds to.
 * @returns Whether the box is in sight.
 */
function recordSight(node: Element, rect: DOMRect, band: Band, batch: Batch): boolean {
  const sight = sightOf(rect, band.x, batch.width, batch.top)
  batch.sights.set(node, sight)
  return sight.shows
}

/**
 * The part of the window in which the page's frame shows its content, which
 * the reading zone is cut to (ADR-0016): its padding box, less a scrollbar
 * along its bottom. A fixed frame keeps its place in the window as the page
 * scrolls, so its box is kept in window coordinates. Any other moves with
 * the page, like its text, so its box is kept in document coordinates.
 *
 * The top of its content lies above its box by as far as it is scrolled.
 * Text above that, as at `top: -9999px`, can never be scrolled into the
 * frame, while text scrolled up in it can. The content of a fixed frame is
 * taken to move with the page, as a smooth-scroll wrapper moves it, like the
 * text's positions, so its top in the window, where it lies when the page is
 * not scrolled, is its top in the document too.
 *
 * @param node - The page's frame.
 * @param scrollY - The scroll position the geometry is read at.
 * @returns The frame and its box.
 */
function measureFrame(node: Element, scrollY: number): MeasuredFrame {
  const fixed = getComputedStyle(node).position === 'fixed'
  const top = node.getBoundingClientRect().top + node.clientTop + (fixed ? 0 : scrollY)
  return { node, fixed, top, bottom: top + node.clientHeight, contentTop: top - node.scrollTop }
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
function findFrame(texts: Text[], windowHeight: number): Element | undefined {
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
 * Text under `visibility: hidden` or `opacity: 0` is. Of rendered text, what
 * is out of sight sideways or above the page, and what the clips of the
 * elements around it cut away, counts as not rendered, and letters are
 * spread evenly over the text's height, and over the width of a line that
 * does not wrap.
 *
 * @param part - An element that holds some of a text element's text directly.
 * @param batch - The measurement, whose bands and sights this adds to.
 * @returns From 0, for text that is not rendered, out of sight, clipped away
 *   or, where anything clips, shown over at most 1 px, to 1, for text that
 *   no clip cuts or that a clip cuts by less than half a font size.
 */
function renderedShare(part: Element, batch: Batch): number {
  const holder = holderOf(part)
  if (!holder) return 0
  // An element under content-visibility: hidden, as hidden="until-found" is
  // in Chromium, has a box, but its content is skipped, also the text
  // directly in it.
  const style = getComputedStyle(holder)
  if (style.contentVisibility === 'hidden') return 0
  // What the clips of the elements around the holder leave of the window.
  const band = clipAround(holder, batch.bands)
  const rect = holder.getBoundingClientRect()
  // Text out of sight, such as a span moved off the window inside a
  // paragraph that is in sight, is not rendered (ADR-0016). It is recorded
  // for the part, which the intersection observer watches.
  if (!recordSight(part, rect, band, batch)) return 0
  const [down, across] = clipsOwn(style)
  // The band inside a holder that does not clip is the band around it.
  // Kept here, it saves clipAround() from reading the holder's style again
  // for the parts inside the holder.
  if (!down && !across) batch.bands.set(holder, band)
  return (
    shownAcross(holder, style, rect, band.x, across) * shownDown(holder, style, rect, band.y, down)
  )
}

/**
 * The share of a holder's text that the clips show from top to bottom
 * (ADR-0016), with letters spread evenly over its height. Text shown too low
 * to be read, which cut() leaves no height, is not rendered, as in
 * measureText(): the share that the pixel of text for screen readers only
 * leaves of a long text would round to a letter. Text with no height of its
 * own has nothing to cut, and counts.
 *
 * @param holder - The element in whose box the text is laid out.
 * @param style - Its computed style.
 * @param rect - Its box, in window coordinates.
 * @param clip - What the clips of the elements around it leave from top to bottom.
 * @param clips - Whether it clips its own content from top to bottom.
 * @returns From 0 to 1.
 */
function shownDown(
  holder: Element,
  style: CSSStyleDeclaration,
  { top, height }: DOMRect,
  clip: Strip,
  clips: boolean,
): number {
  // A holder's own clip cuts its text only when the text does not fit, as
  // under its own -webkit-line-clamp or max-height. It is left out when the
  // text fits, so that the holder's borders cut nothing.
  const own = clips && holder.scrollHeight > holder.clientHeight
  // Nothing clips most text from top to bottom. All of it is rendered then,
  // wherever its box is, so the rest of its box is not looked at.
  if (clip === unclipped.y && !own) return 1
  // A holder whose own clip cuts its text lays the text out from the top of
  // its padding box, as it is scrolled, over its scroll height, and cuts it
  // to the padding box. A holder that does not clip is measured by its box,
  // also when something in it, such as a float, runs on below it.
  if (own) {
    // The top of the padding box, which the text is cut to.
    top += holder.clientTop
    clip = intersect(clip, [top, top + holder.clientHeight])
    // The top of the text, above that by what is scrolled away.
    top -= holder.scrollTop
    height = holder.scrollHeight
  }
  const [start, end] = cut([top, top + height], clip)
  return share(end - start, height, style)
}

/**
 * The share of a line of text that does not wrap that the clips show
 * sideways (ADR-0016), as when `white-space: nowrap; overflow: hidden;
 * text-overflow: ellipsis` cuts it short, or when it lies in an element
 * that does, as a link does in a heading cut so. Letters are spread evenly
 * over the line's width, as over a column's height. Text that wraps keeps
 * all its letters, also when a long word or address runs past the edge,
 * for the width of its content would then leave out the letters of every
 * line, though only that word runs past. So the style is read first, and
 * the layout only for text that does not wrap.
 *
 * @param holder - The element in whose box the text is laid out.
 * @param style - Its computed style.
 * @param rect - Its box, in window coordinates.
 * @param clip - What the clips of the elements around it leave sideways.
 * @param own - Whether it clips its own content sideways.
 * @returns From 0 to 1, which is also what text that wraps gives.
 */
function shownAcross(
  holder: Element,
  style: CSSStyleDeclaration,
  { left, width }: DOMRect,
  clip: Strip,
  own: boolean,
): number {
  // Nothing clips most text sideways, and then nothing more is read.
  if ((clip === unclipped.x && !own) || style.textWrapMode !== 'nowrap') return 1
  // A box lays its line out over the width of its content, which runs past
  // the box when the line does not fit, and cuts it to its padding box if it
  // clips. An inline box, as a link is, has no scroll width, and is as wide
  // as its line. The line is taken to start at the left of the padding box.
  // Where it is scrolled, or runs past the left edge, as right-to-left text
  // does, it still covers the padding box, so the share shown is the same.
  // A box that scrolls on its own sideways therefore shows the share it
  // shows wherever it is scrolled, and its scroll position is not read.
  left += holder.clientLeft
  const line = holder.scrollWidth || width
  if (own) clip = intersect(clip, [left, left + holder.clientWidth])
  const [start, end] = cut([left, left + line], clip)
  return share(end - start, line, style)
}

/**
 * The share of text that a clip shows, from top to bottom or sideways. A
 * clip that cuts away less than half the font size cuts nothing, unless it
 * cuts away all of it. With a tight line height the glyphs run past the
 * line box, and Chromium counts them in the scroll height and makes an
 * inline box taller than its line, so a heading that clips its own text
 * would lose letters to its own glyphs. A hidden line is about a font size
 * high, and that overhang is less than half of it. Sideways, a box's width
 * rounded to whole pixels, or glyphs that lean out of it, as in italics,
 * cut nothing either. The font size is read only when a clip cuts, for a
 * clip that cuts nothing, such as a clearfix's, is common.
 *
 * @param shown - The length of the text that the clip shows, 0 if it is
 *   too short to be read.
 * @param length - The length of the text.
 * @param style - The computed style of the element that holds the text.
 * @returns The share shown, 1 if the clip cuts too little.
 */
const share = (shown: number, length: number, style: CSSStyleDeclaration): number =>
  shown < length && (!shown || length - shown >= Number.parseFloat(style.fontSize) / 2)
    ? shown / length
    : 1

/**
 * The element in whose box a part's text is laid out, unless the text has
 * no box or is in content that is skipped. `checkVisibility()` is false for
 * an element without a box, such as one under `display: none` or `hidden`,
 * `<noscript>`, `<style>` and `<script>`, and for one inside skipped
 * content. It is wrong about the text in three cases: two are put right
 * here, and content-visibility in renderedShare().
 *
 * @param part - An element that holds some of a text element's text directly.
 * @returns The holder, or nothing if the text is not rendered.
 */
function holderOf(part: Element): Element | undefined {
  // An element with display: contents has no box of its own, but its text is
  // rendered in its parent's: the holder of the text.
  let holder: Element | null = part
  while (holder && !holder.checkVisibility()) {
    if (getComputedStyle(holder).display !== 'contents') return
    holder = holder.parentElement
  }
  // A closed <details> skips its content, all but its <summary>.
  if (holder && !holder.matches('details:not([open])')) return holder
}
