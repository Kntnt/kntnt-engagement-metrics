import { describe, expect, it } from 'bun:test'
import { readingZone as exactZone, zoneIntervals } from './zone.js'

// A share such as 2/3 leaves rounding noise in the last bits.
const readingZone = (...args: Parameters<typeof exactZone>) =>
  exactZone(...args).map((edge) => Math.round(edge * 1e9) / 1e9)

describe('readingZone', () => {
  // Scrolled into the middle of a long page, so neither edge applies.
  it('is the middle share of the window', () => {
    expect(readingZone(900, 2 / 3, 500, 2000)).toEqual([150, 750])
    expect(readingZone(600, 0.5, 500, 2000)).toEqual([150, 450])
    expect(readingZone(800, 1, 500, 2000)).toEqual([0, 800])
  })

  it('reaches the top of the window when the page cannot scroll further up', () => {
    expect(readingZone(900, 2 / 3, 0, 2000)).toEqual([0, 750])
    // An elastic overscroll above the top
    expect(readingZone(900, 2 / 3, -40, 2000)).toEqual([0, 750])
  })

  it('reaches the bottom of the window when the page cannot scroll further down', () => {
    expect(readingZone(900, 2 / 3, 2000, 2000)).toEqual([150, 900])
    // Fractional scroll positions can stop just short of the end.
    expect(readingZone(900, 2 / 3, 1999.5, 2000)).toEqual([150, 900])
    expect(readingZone(900, 2 / 3, 1998, 2000)).toEqual([150, 750])
  })

  it('is the whole window on a page that cannot scroll', () => {
    expect(readingZone(900, 2 / 3, 0, 0)).toEqual([0, 900])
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
