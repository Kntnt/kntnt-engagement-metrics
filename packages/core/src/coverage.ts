import { shownSideways } from './geometry.js'
import type { Text } from './text.js'
import { frameInWindow, type Strip, type View } from './zone.js'

/** The distance between the points sampled down an element, in px. */
const step = 20

/**
 * The covered-text check (ADR-0003): finds the strips of the reading zone
 * where the text is under something else, such as a fixed header, a banner
 * or a pop-up.
 *
 * It asks the browser which element is on top at points down the centre
 * line of the part of each text element in the zone that shows sideways,
 * one point in the middle of every 20 px of the element's span inside the
 * zone. Where the answer is neither the element nor something inside it,
 * that strip is covered. A few dozen hit tests find every case the
 * maintainer named; layers that let the pointer through, and covering that
 * leaves the centre line free, are accepted misses.
 *
 * This and the geometry batch are the only places that read layout.
 *
 * @param texts - The text, with geometry cached in document coordinates.
 * @param view - The window's place on the page, and the page's frame.
 * @param zone - The reading zone in window coordinates.
 * @returns Disjoint covered strips in window coordinates, sorted from the
 *   top. They stay valid while the page scrolls, because whatever covers
 *   text is almost always fixed to the window.
 */
export function coveredStrips(texts: readonly Text[], view: View, zone: Strip): Strip[] {
  const { scrollY } = view
  const strips: Strip[] = []
  // A point outside the window hits nothing, so the centre line is clamped
  // to the window's last column of pixels, and a point's height to its last
  // row, or the frame's where it ends higher (ADR-0016): below the frame, a
  // point hits a bottom bar or whatever else lies there.
  const width = window.innerWidth - 1
  const bottom = Math.min(window.innerHeight, frameInWindow(view)?.[1] ?? Infinity) - 1
  for (const { node, top, height, clips } of texts) {
    const from = Math.max(top - scrollY, zone[0])
    const to = Math.min(top - scrollY + height, zone[1])
    // Only text in the zone is sampled, and only its box is read.
    if (from >= to) continue
    // The centre of the part of the box that shows sideways, read now, for
    // text may have moved sideways since the geometry was measured, as a
    // panel that slides in does (ADR-0016). A box that no longer shows at
    // all is out of date, not covered, and gives no strip.
    const [left, shown] = shownSideways(node, clips)
    if (!shown) continue
    const x = Math.min(left + shown / 2, width)
    // Every 20 px from the top of the span is one strip, sampled in its
    // middle, 10 px down. The strips tile the span, so the last one is
    // shorter and sampled in its own middle: a line at the bottom of the
    // span is not left untested. At the window's or the frame's bottom edge
    // that strip can be thinner than a pixel, as 767.94 to 768 is in a window
    // 768 px high. Chromium takes a point to the next whole pixel, so its
    // middle would fall below the window and hit nothing, or below the frame
    // and hit a bar, which marked it covered.
    for (let y = from; y < to; y += step) {
      const end = Math.min(y + step, to)
      if (!node.contains(document.elementFromPoint(x, Math.min((y + end) / 2, bottom))))
        strips.push([y, end])
    }
  }
  return merge(strips)
}

/** Sorts strips from the top and merges those that touch or overlap. */
function merge(strips: Strip[]): Strip[] {
  const merged: Strip[] = []
  for (const [start, end] of strips.sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  return merged
}
