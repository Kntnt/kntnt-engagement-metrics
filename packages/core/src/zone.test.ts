import { describe, expect, it } from 'bun:test'
import { readingZone as exactZone, type Frame, uncovered, zoneIntervals } from './zone.js'

/**
 * The reading zone for a window `windowHeight` high, scrolled to `scrollY`
 * of `maxScroll`, on a page with `frame` or without one. A share such as 0.1
 * leaves rounding noise in the last bits, which is rounded away.
 */
const readingZone = (
  windowHeight: number,
  shares: readonly [number, number],
  scrollY: number,
  maxScroll: number,
  frame?: Frame,
) =>
  exactZone({ windowHeight, scrollY, maxScroll, frame }, shares).map(
    (edge) => Math.round(edge * 1e9) / 1e9,
  )

describe('readingZone', () => {
  // Scrolled into the middle of a long page, so neither edge applies.
  it('runs from its top to its bottom share of the window', () => {
    expect(readingZone(1000, [0.1, 0.8], 500, 2000)).toEqual([100, 800])
    expect(readingZone(600, [0.25, 0.75], 500, 2000)).toEqual([150, 450])
    expect(readingZone(800, [0, 1], 500, 2000)).toEqual([0, 800])
  })

  it('reaches the top of the window when the page cannot scroll further up', () => {
    expect(readingZone(1000, [0.1, 0.8], 0, 2000)).toEqual([0, 800])
    // An elastic overscroll above the top
    expect(readingZone(1000, [0.1, 0.8], -40, 2000)).toEqual([0, 800])
  })

  it('reaches the bottom of the window when the page cannot scroll further down', () => {
    expect(readingZone(1000, [0.1, 0.8], 2000, 2000)).toEqual([100, 1000])
    // Fractional scroll positions can stop just short of the end.
    expect(readingZone(1000, [0.1, 0.8], 1999.5, 2000)).toEqual([100, 1000])
    expect(readingZone(1000, [0.1, 0.8], 1998, 2000)).toEqual([100, 800])
  })

  it('is the whole window on a page that cannot scroll', () => {
    expect(readingZone(1000, [0.1, 0.8], 0, 0)).toEqual([0, 1000])
  })
})

// Where the page has a frame (ADR-0016), the zone ends at the frame's edges:
// the text under a header or a bar outside the frame is out of it.
describe('readingZone on a page with a frame', () => {
  it('ends at the edges of an app shell between a header and a bottom bar', () => {
    // An app shell: the window cannot scroll, so the usual zone is the whole
    // window, 0–768, and the frame lies between a header 60 px high and a
    // bottom bar 56 px high.
    const shell: Frame = { top: 60, bottom: 712, fixed: true, contentTop: 60 }
    expect(readingZone(768, [0.1, 0.8], 0, 0, shell)).toEqual([60, 712])
  })

  it('keeps the usual zone where the frame reaches past it', () => {
    // A smooth-scroll wrapper fills the window, scrolled into a long page.
    const wrapper: Frame = { top: 0, bottom: 1000, fixed: true, contentTop: 0 }
    expect(readingZone(1000, [0.1, 0.8], 500, 2000, wrapper)).toEqual([100, 800])
    // At the top of the page, the zone still reaches the window's top edge.
    expect(readingZone(1000, [0.1, 0.8], 0, 2000, wrapper)).toEqual([0, 800])
  })

  it('reaches an edge of the window where the page cannot scroll further, and is then cut to the frame', () => {
    // A fixed frame below a header 100 px high, in a window scrolled to the end.
    const fixed: Frame = { top: 100, bottom: 950, fixed: true, contentTop: 100 }
    expect(readingZone(1000, [0.2, 0.8], 2000, 2000, fixed)).toEqual([200, 950])
    expect(readingZone(1000, [0.05, 0.8], 0, 2000, fixed)).toEqual([100, 800])
  })

  it('keeps a fixed frame in its place in the window as the page scrolls', () => {
    const fixed: Frame = { top: 60, bottom: 600, fixed: true, contentTop: 60 }
    expect(readingZone(1000, [0.1, 0.8], 300, 2000, fixed)).toEqual([100, 600])
    expect(readingZone(1000, [0.1, 0.8], 900, 2000, fixed)).toEqual([100, 600])
  })

  it('moves a frame that is not fixed with the page, like its text', () => {
    // The frame is 60–860 in the document, below a header 60 px high.
    const moving: Frame = { top: 60, bottom: 860, fixed: false, contentTop: 60 }
    expect(readingZone(1000, [0.1, 0.8], 0, 2000, moving)).toEqual([60, 800])
    // Scrolled 300 px down, the frame is 60 − 300 = −240 to 560 in the window.
    expect(readingZone(1000, [0.1, 0.8], 300, 2000, moving)).toEqual([100, 560])
  })

  it('is empty, at no height, where the frame is out of the window', () => {
    const moving: Frame = { top: 60, bottom: 860, fixed: false, contentTop: 60 }
    const [top, bottom] = readingZone(1000, [0.1, 0.8], 1500, 2000, moving)
    expect(bottom).toBe(top)
  })
})

describe('zoneIntervals', () => {
  // The window is scrolled to 1000, and the zone is 150–750 in the window,
  // so 1150–1750 in the document.
  const scrollY = 1000
  const zone: [number, number] = [150, 750]

  it('is the whole element when it lies inside the zone', () => {
    expect(zoneIntervals(1200, 100, scrollY, zone)).toEqual([[0, 1]])
  })

  it('is empty when the element lies above or below the zone', () => {
    expect(zoneIntervals(1000, 100, scrollY, zone)).toEqual([])
    expect(zoneIntervals(1800, 100, scrollY, zone)).toEqual([])
  })

  it('is the lower part of an element across the top of the zone', () => {
    expect(zoneIntervals(1100, 200, scrollY, zone)).toEqual([[0.25, 1]])
  })

  it('is the upper part of an element across the bottom of the zone', () => {
    expect(zoneIntervals(1650, 200, scrollY, zone)).toEqual([[0, 0.5]])
  })

  it('is the middle of an element taller than the zone', () => {
    expect(zoneIntervals(850, 1200, scrollY, zone)).toEqual([[0.25, 0.75]])
  })

  it('is empty for an element of height 0, such as a closed accordion', () => {
    expect(zoneIntervals(1300, 0, scrollY, zone)).toEqual([])
  })
})

describe('zoneIntervals with covered strips', () => {
  // The element is 1200–1400 in the document and the window is scrolled to
  // 1000, so the element is 200–400 in the window, inside the whole-window
  // zone. Covered strips are in window coordinates, like the zone.
  const scrollY = 1000
  const zone: [number, number] = [0, 800]

  /** The element's zone intervals, minus the covered strips. */
  const visible = (
    top: number,
    height: number,
    zone: [number, number],
    covered: [number, number][],
  ) => uncovered(zoneIntervals(top, height, scrollY, zone), top, height, scrollY, covered)

  it('leaves out a strip across the middle of the element', () => {
    expect(visible(1200, 200, zone, [[250, 300]])).toEqual([
      [0, 0.25],
      [0.5, 1],
    ])
  })

  it('leaves out a fixed header over the top of the element', () => {
    expect(visible(1200, 200, zone, [[0, 250]])).toEqual([[0.25, 1]])
  })

  it('leaves out several strips, and ignores those beside the element', () => {
    const covered: [number, number][] = [
      [0, 60],
      [220, 240],
      [380, 450],
      [700, 800],
    ]
    expect(visible(1200, 200, zone, covered)).toEqual([
      [0, 0.1],
      [0.2, 0.9],
    ])
  })

  it('is empty when the element is covered entirely', () => {
    expect(visible(1200, 200, zone, [[150, 450]])).toEqual([])
  })

  it('subtracts the strips from the part inside the zone only', () => {
    // The zone is 300–800, so only the lower half of the element is in it.
    expect(visible(1200, 200, [300, 800], [[350, 360]])).toEqual([
      [0.5, 0.75],
      [0.8, 1],
    ])
  })
})
