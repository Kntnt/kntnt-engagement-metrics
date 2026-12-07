import type { Inspection } from '@kntnt/engagement-metrics'
import { boxOf, element } from './dom.js'

/** A part of inspect mode that shows an inspection. */
export interface Part {
  readonly node: HTMLElement
  /** Shows `inspection`, replacing what was shown before. */
  draw(inspection: Inspection): void
}

/**
 * The layer's styles. Nothing in it takes pointer events, so the page works
 * as usual under it, and the core's covered-text check, which hit-tests
 * with elementFromPoint (ADR-0003), sees through it to the text.
 */
export const layerStyle = `
.layer {
  pointer-events: none;
}
.page {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2147483646;
}
.window {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  overflow: hidden;
}
.zone, .covered, .text, .credited {
  position: absolute;
  box-sizing: border-box;
}
.zone, .covered, .credited {
  left: 0;
  right: 0;
}
.zone {
  background: rgb(30 110 230 / 7%);
  border-block: 1px dashed rgb(30 110 230 / 70%);
}
.covered {
  background: repeating-linear-gradient(-45deg, rgb(210 40 40 / 40%) 0 4px, transparent 4px 10px);
}
.text {
  outline: 1px dashed rgb(220 130 0 / 80%);
  background: rgb(220 130 0 / 10%);
}
.credited {
  background: rgb(0 160 70 / 30%);
}
`

/**
 * The page layer: the reading zone as a band, the covered strips, and each
 * text element's credited and uncredited parts. It is drawn in elements of
 * its own and never touches the page's.
 *
 * The zone and the strips are in window coordinates, as inspect() gives
 * them, so they sit in a part fixed to the window. The text boxes are in a
 * part that scrolls with the page, so that they stay on their text between
 * updates while the page scrolls.
 *
 * @returns The layer, to put in the overlay's shadow root and draw.
 */
export function layer(): Part {
  const zone = element('div', { className: 'zone' })
  const frame = element('div', { className: 'window' }, zone)
  const page = element('div', { className: 'page' })
  return {
    node: element('div', { className: 'layer' }, page, frame),
    draw(inspection) {
      const { top, bottom } = inspection.zone
      place(zone, { top, height: bottom - top })
      const strips = inspection.covered.map(([top, bottom]) =>
        place(element('div', { className: 'covered' }), { top, height: bottom - top }),
      )
      frame.replaceChildren(zone, ...strips)
      // The text boxes are placed from where the part that holds them is,
      // which is wherever the page's layout has put the overlay.
      const origin = page.getBoundingClientRect()
      page.replaceChildren(...inspection.text.flatMap((text) => textBox(text, origin)))
    },
  }
}

/**
 * A text element's box, as the core measured it, with its credited shares
 * filled. It is the element's box cut to the clips around it, so that a
 * "Read more" preview is drawn as far as it is shown. Text that is not
 * rendered, such as a closed accordion, has no box. Its rect does not tell:
 * in Chromium, text in a closed `<details>` or folded by its container's
 * overflow still has a rect, on top of the text after it.
 */
function textBox(
  { node, box: { top, bottom }, credited }: Inspection['text'][number],
  origin: DOMRect,
): HTMLElement[] {
  if (!(bottom > top)) return []
  // Clips cut only from top to bottom, so the rect gives the sides. Read
  // through the prototype, for the text can be a form (see dom.ts).
  const rect = boxOf(node)
  const shares = credited.map(([start, end]) => {
    const share = element('div', { className: 'credited' })
    share.style.top = `${start * 100}%`
    share.style.height = `${(end - start) * 100}%`
    return share
  })
  const text = element('div', { className: 'text' }, ...shares)
  return [
    place(text, {
      top: top - origin.top,
      height: bottom - top,
      left: rect.left - origin.left,
      width: rect.width,
    }),
  ]
}

/**
 * Places one of the layer's own elements, in px. It sets the style through
 * the CSSOM, which a Content Security Policy that forbids inline styles
 * allows.
 */
function place(
  node: HTMLElement,
  box: { top: number; height: number; left?: number; width?: number },
): HTMLElement {
  for (const [property, value] of Object.entries(box)) {
    node.style.setProperty(property, `${value}px`)
  }
  return node
}
