import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { coveredStrips, sameStrips } from './coverage.js'
import type { Text } from './text.js'
import type { Strip, View } from './zone.js'

// jsdom has no layout and no elementFromPoint. These tests give each element
// a box in window coordinates and answer elementFromPoint from those boxes,
// so that what they check is the sampling and the merging. Real hit testing
// is tested in Playwright. Each text element's box sideways is what
// getBoundingClientRect() gives when the check runs.

/**
 * An element on the fake page and its box in window coordinates,
 * `[top, bottom)`. A box with no element is where the hit test finds none.
 */
type Box = [node: Element | null, top: number, bottom: number]

let boxes: Box[]
const hit = mock((_x: number, y: number): Element | null => {
  // The first box that holds the point is on top.
  const box = boxes.find(([, top, bottom]) => y >= top && y < bottom)
  return box ? box[0] : document.body
})

/** Each element's left and width in the window, as getBoundingClientRect() gives them. */
let sideways: Map<Element, [left: number, width: number]>
let rects: ReturnType<typeof spyOn>

beforeEach(() => {
  boxes = []
  sideways = new Map()
  hit.mockClear()
  Document.prototype.elementFromPoint = hit
  rects = spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    const [left, width] = sideways.get(this) ?? [0, 0]
    return { left, width, right: left + width } as DOMRect
  })
})

afterEach(() => {
  rects.mockRestore()
  document.body.textContent = ''
})

// The page is scrolled to 600 and the zone is the whole window, unless a
// test says otherwise.
const scrollY = 600
const view: View = { scrollY, windowHeight: 768, maxScroll: 5000 }
const whole: [number, number] = [0, 768]

/** An element added to the page, so that `contains` works. */
const element = (tag = 'p') => document.body.appendChild(document.createElement(tag))

/**
 * A text element at `top`–`bottom` in the window, behind any box added
 * before it, and at `left` with `width` sideways, inside the elements
 * `clips` that clip it sideways. Its geometry is cached in document
 * coordinates, as `measure()` caches it.
 */
const text = (
  top: number,
  bottom: number,
  left = 200,
  width = 600,
  clips: Element[] = [],
): Text => {
  const node = element()
  boxes.push([node, top, bottom])
  sideways.set(node, [left, width])
  const height = bottom - top
  return {
    node,
    letters: 100,
    allLetters: 100,
    waiting: 0,
    parts: new Map(),
    top: top + scrollY,
    height,
    clips,
    credited: [],
    available: [],
  }
}

/** An element that clips the text inside it sideways, at `left` with `width`, with a border of 2 px. */
const clip = (left: number, width: number) => {
  const node = element('div')
  // A border without a style computes to no width, as jsdom computes it
  // since version 31, and as a browser does.
  node.style.border = '2px solid'
  sideways.set(node, [left, width])
  return node
}

/** Something on top of the text from `top` to `bottom` in the window. */
const cover = (top: number, bottom: number) => {
  boxes.unshift([element('div'), top, bottom])
}

/** The y of every point sampled so far. */
const sampled = () => hit.mock.calls.map(([, y]) => y)

describe('coveredStrips', () => {
  it('finds nothing covered when every point hits the text', () => {
    expect(coveredStrips([text(100, 300)], view, whole)).toEqual([])
  })

  it('finds a fixed header over the top of the text, in window coordinates', () => {
    cover(0, 64)
    // Points at 10, 30 and 50 hit the header, and the 20 px strip around
    // each is covered.
    expect(coveredStrips([text(0, 200)], view, whole)).toEqual([[0, 60]])
  })

  it('counts a point on something inside the text, such as a link, as visible', () => {
    const paragraph = text(100, 300)
    const link = paragraph.node.appendChild(document.createElement('a'))
    boxes.unshift([link, 150, 170])
    expect(coveredStrips([paragraph], view, whole)).toEqual([])
  })

  it('counts a point on an element around the text as visible, as under pointer-events: none', () => {
    // The hit test skips text with pointer-events: none, or under
    // visibility: hidden, and finds what lies under it: the article around
    // it, or the body.
    const article = element('article')
    const paragraph = text(100, 300)
    article.appendChild(paragraph.node)
    boxes.unshift([article, 100, 200])
    boxes.unshift([document.body, 200, 300])
    expect(coveredStrips([paragraph], view, whole)).toEqual([])
  })

  it('still finds a cover over text the hit test skips, for it is not around the text', () => {
    const paragraph = text(100, 300)
    boxes.unshift([document.body, 100, 300])
    cover(100, 160)
    expect(coveredStrips([paragraph], view, whole)).toEqual([[100, 160]])
  })

  it('counts a point that hits no element at all as covered', () => {
    const paragraph = text(100, 300)
    boxes.unshift([null, 100, 200])
    expect(coveredStrips([paragraph], view, whole)).toEqual([[100, 200]])
  })

  it('merges the covered strips of adjacent elements into one', () => {
    cover(120, 220)
    const texts = [text(100, 160), text(160, 260)]
    expect(coveredStrips(texts, view, whole)).toEqual([[120, 220]])
  })

  it('keeps strips that do not touch apart, sorted from the top', () => {
    cover(0, 64)
    cover(520, 768)
    // Listed bottom first, as in a layout that moves elements around.
    const texts = [text(400, 600), text(0, 200)]
    expect(coveredStrips(texts, view, whole)).toEqual([
      [0, 60],
      [520, 600],
    ])
  })

  it('samples only the part of the text inside the zone', () => {
    cover(0, 768)
    // An element across each edge of the zone 128–455, and one below it.
    const texts = [text(100, 300), text(300, 500), text(600, 700)]
    expect(coveredStrips(texts, view, [128, 455])).toEqual([[128, 455]])
    const ys = sampled()
    expect(Math.min(...ys)).toBe(138)
    expect(Math.max(...ys)).toBeLessThan(455)
  })

  it('samples every 20 px from 10 px below the top, and the last, shorter strip in its middle', () => {
    cover(0, 768)
    // 0–47 is two strips of 20 px and one of 7 px.
    expect(coveredStrips([text(0, 47)], view, whole)).toEqual([[0, 47]])
    expect(sampled()).toEqual([10, 30, 43.5])
  })

  it('samples a span shorter than one strip in its middle', () => {
    cover(0, 64)
    // Only the last 8 px of the element are in the zone, all under the header.
    expect(coveredStrips([text(-200, 8)], view, whole)).toEqual([[0, 8]])
    expect(sampled()).toEqual([4])
  })

  it('samples down the centre of the part of the box inside the window', () => {
    const xs = (left: number, width: number) => {
      hit.mockClear()
      coveredStrips([text(0, 20, left, width)], view, whole)
      return hit.mock.calls.map(([x]) => x)
    }
    expect(xs(200, 600)).toEqual([500])
    // Half beside the window on the left, and on the right. A paragraph
    // wider than the window is sampled in the window's middle.
    expect(xs(-400, 800)).toEqual([200])
    expect(xs(600, 800)).toEqual([812])
    expect(xs(-200, 1424)).toEqual([512])
  })

  it('samples down the centre of the part inside the boxes that clip it sideways', () => {
    // A carousel's padding box is 174–850, and 60 % of a slide has come in.
    const carousel = clip(172, 680)
    coveredStrips([text(0, 20, 444, 680, [carousel])], view, whole)
    expect(hit.mock.calls.map(([x]) => x)).toEqual([647])
  })

  it('gives no strip for a box that no longer shows at all, and tests no point in it', () => {
    cover(0, 768)
    // Slid out of the window since the geometry was measured, and out of
    // its carousel.
    const carousel = clip(172, 680)
    const texts = [text(0, 200, 1100, 300), text(200, 400, 852, 680, [carousel])]
    expect(coveredStrips(texts, view, whole)).toEqual([])
    expect(hit).not.toHaveBeenCalled()
  })

  it('reads the boxes of the text in the zone only', () => {
    const texts = [text(100, 300), text(600, 700)]
    coveredStrips(texts, view, [0, 455])
    expect(rects.mock.contexts).toEqual([texts[0]?.node])
  })

  it("samples a strip thinner than a pixel at the window's bottom edge on its last row", () => {
    // The text runs on below the window from 747.9375, so its last strip is
    // 767.9375–768. Chromium rounds the strip's middle to 768, below the
    // window, where it hits nothing.
    const bottom = window.innerHeight
    expect(coveredStrips([text(bottom - 20.0625, bottom + 100)], view, whole)).toEqual([])
    expect(sampled()).toEqual([bottom - 10.0625, bottom - 1])
  })

  it("samples a strip thinner than a pixel at the frame's bottom edge on its last row", () => {
    // An app shell's frame ends at 712, where a bottom bar begins (ADR-0016),
    // and the text runs on below it from 691.5, so its last strip is
    // 711.5–712. Chromium takes the strip's middle to 712, on the bar.
    cover(712, 768)
    const shell: View = { ...view, frame: { top: 60, bottom: 712, fixed: true, contentTop: 60 } }
    expect(coveredStrips([text(691.5, 900)], shell, [60, 712])).toEqual([])
    expect(sampled()).toEqual([701.5, 711])
  })

  it('samples the last row of a frame that moves with the page where it is now', () => {
    // The frame is 60–712 in the document, and the window is scrolled to 600,
    // so the frame ends at 112 in the window.
    cover(112, 768)
    const moving: View = { ...view, frame: { top: 60, bottom: 712, fixed: false, contentTop: 60 } }
    expect(coveredStrips([text(91.5, 300)], moving, [76.8, 112])).toEqual([])
    expect(sampled()).toEqual([101.5, 111])
  })

  it('finds nothing in an element of height 0, such as a closed accordion', () => {
    cover(0, 768)
    expect(coveredStrips([text(100, 100)], view, whole)).toEqual([])
    expect(sampled()).toEqual([])
  })
})

describe('sameStrips', () => {
  it('tells strips that are the same from strips that differ in any way', () => {
    const header: Strip = [0, 64]
    const banner: Strip = [700, 768]
    expect(sameStrips([], [])).toBe(true)
    expect(sameStrips([header, banner], [[0, 64], banner])).toBe(true)
    expect(sameStrips([header], [])).toBe(false)
    expect(sameStrips([], [header])).toBe(false)
    expect(sameStrips([header], [header, banner])).toBe(false)
    expect(sameStrips([header], [[0, 64.5]])).toBe(false)
    expect(sameStrips([header], [[1, 64]])).toBe(false)
  })
})
