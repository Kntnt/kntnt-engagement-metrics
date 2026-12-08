import { type Band, clipAround, clipsOwn, cut, unclipped } from './clip.js'
import { setLetters } from './clock.js'
import { callElement, fromDocument, fromElement } from './dom.js'
import { inSight, pageTop } from './sight.js'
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
   * The size of the border box of each element that the size observer
   * watches, as this measurement read it, so that a report of the same size
   * measures nothing (#58). The observer reports each element once after it
   * begins to watch it, whether its size changed or not.
   */
  readonly sizes?: WeakMap<Element, string>
}

/** What one measurement shares between the boxes it looks at. */
interface Batch {
  /** The band inside each element looked at so far, shared by the text inside it. */
  readonly bands: Map<Element, Band>
  /** `innerWidth`. */
  readonly width: number
  /** The top of the page, in window coordinates. */
  readonly top: number
  /** The size of each element the size observer watches, as read. */
  readonly sizes: WeakMap<Element, string>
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
 * two tab panels of the same height, is noticed only at the next measurement,
 * and so is text that comes into sight sideways or leaves it, as a slide of
 * a carousel does (ADR-0016).
 *
 * @param texts - The text, whose geometry is cached on it in place.
 * @param root - The text root, whose size the size observer watches too.
 * @returns The window's place on the page and the page's frame, as of this
 *   measurement, and the sizes of what the size observer watches.
 */
export function measure(texts: Text[], root?: Element): Measured {
  const scrollY = window.scrollY
  // Read again on every measurement: on phones the window's height changes
  // when the address bar shows or hides.
  const windowHeight = window.innerHeight
  const node = findFrame(texts, windowHeight)
  const frame = node && measureFrame(node, scrollY)
  const batch: Batch = {
    bands: new Map(),
    width: window.innerWidth,
    top: pageTop({ scrollY, frame }),
    sizes: new WeakMap(),
  }
  // The size observer watches these too, so their sizes are read with the
  // text's, which measureText() keeps.
  for (const node of [fromDocument('documentElement'), root, frame?.node]) {
    if (node) keep(batch.sizes, node, callElement(node, 'getBoundingClientRect'))
  }
  // The page's frame clips nothing (ADR-0016). clipAround() stops at its
  // band, so the elements around it clip nothing either, while folds inside
  // it still clip.
  if (node) batch.bands.set(node, unclipped)
  for (const text of texts) measureText(text, scrollY, batch)
  return {
    scrollY,
    windowHeight,
    maxScroll: Math.max(0, fromDocument('documentElement').scrollHeight - windowHeight),
    frame,
    sizes: batch.sizes,
  }
}

/**
 * Keeps the size of an element's border box, which the size observer
 * reports, as this measurement read it, in one value that compares with
 * `!==`, as the size observer's callback makes it of a report.
 *
 * @param sizes - The sizes of this measurement.
 * @param node - The element.
 * @param rect - Its box.
 */
const keep = (sizes: WeakMap<Element, string>, node: Element, { width, height }: DOMRect) =>
  sizes.set(node, `${width} ${height}`)

/**
 * Measures one text element, and caches its position, its height and its
 * rendered letters on it.
 *
 * @param text - The text element.
 * @param scrollY - The scroll position the geometry is read at.
 * @param batch - The measurement, whose bands this adds to.
 */
function measureText(text: Text, scrollY: number, batch: Batch): void {
  const rect = callElement(text.node, 'getBoundingClientRect')
  keep(batch.sizes, text.node, rect)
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
  // or until a measurement finds it in sight.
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
 * @param batch - The measurement, whose bands this adds to.
 * @returns Whole letters, as the parts were counted in. A share that layout
 *   leaves a hair off 1, or that moves by a fraction of a pixel between
 *   measurements, then changes neither the element's letters nor where
 *   setLetters() places its credit.
 */
function renderedLetters(text: Text, rect: DOMRect, band: Band, batch: Batch): number {
  if (!inSight(rect, band.x, batch.width, batch.top)) return 0
  let letters = 0
  for (const [part, count] of text.parts) letters += count * renderedShare(part, batch)
  return Math.round(letters)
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
  const box = callElement(node, 'getBoundingClientRect')
  const top = box.top + fromElement(node, 'clientTop') + (fixed ? 0 : scrollY)
  return {
    node,
    fixed,
    top,
    bottom: top + fromElement(node, 'clientHeight'),
    contentTop: top - fromElement(node, 'scrollTop'),
  }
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
 * <body> and <html> are never the frame: a frame stands in for the window,
 * and their overflow usually applies to the window itself. overflow-x:
 * hidden on either, common to keep a page from scrolling sideways, makes
 * overflow-y compute to auto, and <html>, taken for the frame, would end the
 * zone at the bottom of the document's first screen. A page that scrolls its
 * text in <body>, with the window locked, therefore has no frame.
 *
 * Any element around the text may be a form, such as the one ASP.NET Web
 * Forms puts a whole page in, whose fields can shadow its properties, so
 * they are read through the prototype (see dom.ts).
 *
 * @param texts - The text, in document order. Only the elements from the one
 *   around both the first and the last text upwards hold all of it, so only
 *   their styles are read.
 * @param windowHeight - The window's height, in pixels.
 * @returns The frame, or nothing if the page has none.
 */
function findFrame(texts: Text[], windowHeight: number): Element | undefined {
  const last = texts.at(-1)?.node ?? null
  const first = texts[0]?.node
  const body = fromDocument('body')
  const documentElement = fromDocument('documentElement')
  for (
    let node = first && up(first);
    node && node !== body && node !== documentElement;
    node = up(node)
  ) {
    if (!callElement(node, 'contains', last)) continue
    const style = getComputedStyle(node)
    const height = () => fromElement(node, 'clientHeight')
    // Fixed, or with overflow-y auto or scroll and content higher than its
    // box, which is read only then. overflow-x: hidden alone, or a
    // clearfix's overflow: auto, makes overflow-y compute to auto in a
    // wrapper that never scrolls, and taken for the frame, such a wrapper
    // would turn off a fold around it.
    if (
      (style.position === 'fixed' ||
        (/auto|scroll/.test(style.overflowY) && fromElement(node, 'scrollHeight') > height())) &&
      height() >= windowHeight / 2
    )
      return node
  }
}

/** The element around `node`, read through the prototype (see dom.ts). */
const up = (node: Element) => fromElement(node, 'parentElement')

/**
 * The share of the text held directly by a part that is rendered (ADR-0016).
 * Text that has no box, or is in content that is skipped, is not rendered.
 * Text under `visibility: hidden` or `opacity: 0` is. Of rendered text, what
 * is out of sight sideways or above the page, and what the clips of the
 * elements around it cut away from top to bottom, counts as not rendered,
 * and letters are spread evenly over the text's height. A line that does
 * not wrap and is cut short sideways, as by an ellipsis, counts all its
 * letters (ADR-0016).
 *
 * @param part - An element that holds some of a text element's text directly.
 * @param batch - The measurement, whose bands this adds to.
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
  const rect = callElement(holder, 'getBoundingClientRect')
  // Text out of sight, such as a span moved off the window inside a
  // paragraph that is in sight, is not rendered (ADR-0016).
  if (!inSight(rect, band.x, batch.width, batch.top)) return 0
  const [down, across] = clipsOwn(style)
  // The band inside a holder that does not clip is the band around it.
  // Kept here, it saves clipAround() from reading the holder's style again
  // for the parts inside the holder.
  if (!down && !across) batch.bands.set(holder, band)
  return shownDown(holder, style, rect, band.y, down)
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
  // The holder may be a form, whose fields can shadow its properties (see dom.ts).
  const read = (key: 'scrollHeight' | 'clientHeight' | 'clientTop' | 'scrollTop') =>
    fromElement(holder, key)
  const own = clips && read('scrollHeight') > read('clientHeight')
  // Nothing clips most text from top to bottom. All of it is rendered then,
  // wherever its box is, so the rest of its box is not looked at.
  if (clip === unclipped.y && !own) return 1
  // A holder whose own clip cuts its text lays the text out from the top of
  // its padding box, as it is scrolled, over its scroll height, and cuts it
  // to the padding box. A holder that does not clip is measured by its box,
  // also when something in it, such as a float, runs on below it.
  if (own) {
    // The top of the padding box, which the text is cut to.
    top += read('clientTop')
    clip = intersect(clip, [top, top + read('clientHeight')])
    // The top of the text, above that by what is scrolled away.
    top -= read('scrollTop')
    height = read('scrollHeight')
  }
  const [start, end] = cut([top, top + height], clip)
  return share(end - start, height, style)
}

/**
 * The share of text that a clip shows from top to bottom. A clip that cuts
 * away less than half the font size cuts nothing, unless it cuts away all
 * of it. With a tight line height the glyphs run past the line box, and
 * Chromium counts them in the scroll height and makes an inline box taller
 * than its line, so a heading that clips its own text would lose letters to
 * its own glyphs. A hidden line is about a font size high, and that
 * overhang is less than half of it. The font size is read only when a clip
 * cuts, for a clip that cuts nothing, such as a clearfix's, is common.
 *
 * @param shown - The height of the text that the clip shows, 0 if it is
 *   too short to be read.
 * @param height - The height of the text.
 * @param style - The computed style of the element that holds the text.
 * @returns The share shown, 1 if the clip cuts too little.
 */
const share = (shown: number, height: number, style: CSSStyleDeclaration): number =>
  shown < height && (!shown || height - shown >= Number.parseFloat(style.fontSize) / 2)
    ? shown / height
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
  // A part, and an element around it, may be a form, whose fields can shadow
  // its methods (see dom.ts).
  let holder: Element | null = part
  while (holder && !callElement(holder, 'checkVisibility')) {
    if (getComputedStyle(holder).display !== 'contents') return
    holder = up(holder)
  }
  // A closed <details> skips its content, all but its <summary>.
  if (holder && !callElement(holder, 'matches', 'details:not([open])')) return holder
}
