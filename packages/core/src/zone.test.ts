import { describe, expect, it } from 'bun:test'
import { readingZone as exactZone, uncovered, zoneIntervals } from './zone.js'

// A share such as 0.1 leaves rounding noise in the last bits.
const readingZone = (...args: Parameters<typeof exactZone>) =>
  exactZone(...args).map((edge) => Math.round(edge * 1e9) / 1e9)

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
