import { callElement, fromDocument, fromElement } from './dom.js'
import { intersect, type Strip } from './zone.js'

/**
 * The part of the window that the clips of the elements around an element
 * leave rendered (ADR-0016), in window coordinates.
 */
export interface Band {
  /** From top to bottom, `[top, bottom]`. It holds nothing if `top` is not above `bottom`. */
  readonly y: Strip
  /** Sideways, `[left, right]`. */
  readonly x: Strip
  /** The elements that clip it sideways, outermost first. */
  readonly by: readonly Element[]
}

/** No clip: the whole page, from top to bottom and sideways. */
export const unclipped: Band = { y: [-Infinity, Infinity], x: [-Infinity, Infinity], by: [] }

/**
 * The band of the window, in window coordinates, that the clips of the
 * elements around `inner` leave rendered (ADR-0016): its parent's and that
 * of every element around the parent, but not its own. An element clips its
 * content to its padding box, from top to bottom when its `overflow-y` is
 * not `visible`, and sideways when its `overflow-x` is not. One computes to
 * `auto` when the other is set, so `overflow-x: hidden` alone clips from top
 * to bottom too, though usually nothing. A box clipped sideways is not cut
 * there, but is out of sight unless more than half of it shows.
 *
 * A box that scrolls on its own clips to where it is scrolled when the
 * geometry is measured. Scrolling inside it is not followed. A box around all
 * the text that scrolls on its own, its content higher than it, or is fixed,
 * and is at least half the window high, is the page's frame, which measure()
 * makes clip nothing before any text is measured.
 *
 * @param inner - The element inside the clips: a text element, the holder
 *   of a part's text, or an element around one of them.
 * @param bands - The band inside each element looked at so far in this
 *   batch, which this adds to: the elements around the text are shared by
 *   much of it.
 * @returns The band, which is `unclipped` itself if no element clips.
 */
export function clipAround(inner: Element, bands: Map<Element, Band>): Band {
  // Any element around the text may be a form, whose fields can shadow its
  // properties (see dom.ts).
  const node = fromElement(inner, 'parentElement')
  // The overflow of <body> and <html> usually applies to the window, as
  // when a page locks scrolling under a dialog.
  if (!node || node === fromDocument('body') || node === fromDocument('documentElement')) {
    return unclipped
  }
  let band = bands.get(node)
  if (band) return band
  band = clipAround(node, bands)
  const style = getComputedStyle(node)
  const [down, across] = clipsOwn(style)
  if (down || across) {
    const [top, bottom, left, right] = paddingBox(node, style)
    band = {
      y: down ? intersect(band.y, [top, bottom]) : band.y,
      x: across ? intersect(band.x, [left, right]) : band.x,
      by: across ? [...band.by, node] : band.by,
    }
  }
  bands.set(node, band)
  return band
}

/**
 * The part of a text element's box that shows sideways now: inside the
 * window and inside every box around it that clips it sideways (ADR-0016).
 * The covered-text check reads it when it runs, because text may have moved
 * sideways since the geometry was measured, as a panel that slides in does.
 *
 * @param node - The text element.
 * @param clips - The elements around it that clip it sideways, as of the
 *   latest measurement.
 * @returns `[left, right]` of the part that shows, in window coordinates,
 *   with nothing between them if no more than a pixel of it does.
 */
export function shownSideways(node: Element, clips: readonly Element[]): Strip {
  let band: Strip = [0, window.innerWidth]
  for (const clip of clips) {
    const [, , left, right] = paddingBox(clip)
    band = intersect(band, [left, right])
  }
  const { left, right } = callElement(node, 'getBoundingClientRect')
  return cut([left, right], band)
}

/**
 * An element's padding box, in window coordinates, which it clips its
 * content to. In fractions of a pixel, as the boxes inside it are measured,
 * so that a clip around text that fits cuts none of it.
 *
 * @param node - The element.
 * @param style - Its computed style, if already read.
 * @returns `[top, bottom, left, right]`.
 */
function paddingBox(
  node: Element,
  style = getComputedStyle(node),
): [top: number, bottom: number, left: number, right: number] {
  const { top, bottom, left, right } = callElement(node, 'getBoundingClientRect')
  const border = (side: string) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`))
  return [
    top + border('top'),
    bottom - border('bottom'),
    left + border('left'),
    right - border('right'),
  ]
}

/**
 * Whether an element clips its content, from top to bottom and sideways.
 * Overflow applies only to an element with a box of its own that is not
 * inline. One with display: contents has no box, and its rect is empty,
 * which would clip away everything inside it.
 *
 * @param style - The element's computed style. Its display is read only if
 *   its overflow is not visible, which is seldom: every property read from
 *   a computed style costs.
 * @returns Whether it clips from top to bottom, and whether it clips sideways.
 */
export function clipsOwn(style: CSSStyleDeclaration): [down: boolean, across: boolean] {
  const clips = (overflow: string) =>
    overflow !== 'visible' && style.display !== 'contents' && style.display !== 'inline'
  return [clips(style.overflowY), clips(style.overflowX)]
}

/**
 * The part of a span inside a clip, if it is long enough to be read: down a
 * box from top to bottom, or across it sideways.
 *
 * @param span - The span, in window coordinates.
 * @param clip - The clip, in window coordinates.
 * @returns What is left of the span, which ends where it starts if that is
 *   too short to be read.
 */
export function cut(span: Strip, clip: Strip): Strip {
  // The length in pixels of text that cannot be read (ADR-0016): text shown
  // over this or less, such as text folded to nothing, or clipped to the box
  // of 1 px that hides text for screen readers only, counts as not rendered.
  // Both a text element's box and the text of a part are cut here, so
  // neither needs to compare with it.
  const unreadable = 1
  const [start, end] = intersect(span, clip)
  return [start, end - start > unreadable ? end : start]
}
