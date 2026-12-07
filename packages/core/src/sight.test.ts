import { describe, expect, it } from 'bun:test'
import { inSight, pageTop } from './sight.js'
import type { Strip } from './zone.js'

// A carousel narrower than the window, as in carousel.html at 1024 px: the
// carousel clips its slides sideways to 172–852, and each slide is as wide
// as the carousel. The slides lie 191–411 px from the window's top.

/** A box in window coordinates, as getBoundingClientRect() gives it. */
const rect = (left: number, width: number, top = 191, height = 220) => ({
  left,
  right: left + width,
  width,
  top,
  bottom: top + height,
  height,
})

/** What the carousel leaves of the window sideways. */
const carousel: Strip = [172, 852]

/** No clip sideways: the window alone decides. */
const unclipped: Strip = [-Infinity, Infinity]

describe('inSight', () => {
  it('is true for a slide when more than half of it shows in its carousel', () => {
    expect(inSight(rect(172, 680), carousel, 1024, 0)).toBe(true)
    expect(inSight(rect(444, 680), carousel, 1024, 0)).toBe(true)
    expect(inSight(rect(580, 680), carousel, 1024, 0)).toBe(false)
    expect(inSight(rect(852, 680), carousel, 1024, 0)).toBe(false)
    // Exactly half is not more than half.
    expect(inSight(rect(512, 680), carousel, 1024, 0)).toBe(false)
  })

  it('takes the window for the space where nothing clips the box sideways', () => {
    expect(inSight(rect(-9999, 300), unclipped, 1024, 0)).toBe(false)
    expect(inSight(rect(1024, 280), unclipped, 1024, 0)).toBe(false)
    expect(inSight(rect(856, 280), unclipped, 1024, 0)).toBe(true)
  })

  it('is true for a box wider than its space that fills more than half of it', () => {
    // A paragraph of 1400 px, centred in a window of 1024 px.
    expect(inSight(rect(-188, 1400), unclipped, 1024, 0)).toBe(true)
    expect(inSight(rect(600, 1400), unclipped, 1024, 0)).toBe(false)
  })

  it('is true for a box with no width, which has nothing to cut', () => {
    expect(inSight(rect(-9999, 0), unclipped, 1024, 0)).toBe(true)
  })

  it('is false for a box entirely above the top of the page', () => {
    // The window is scrolled 500 px, so the page's top is at -500.
    expect(inSight(rect(172, 300, -10_200, 40), unclipped, 1024, -500)).toBe(false)
    expect(inSight(rect(172, 300, -520, 40), unclipped, 1024, -500)).toBe(true)
  })
})

describe('pageTop', () => {
  it('is the top of the document on a page without a frame', () => {
    expect(pageTop({ scrollY: 500 })).toBe(-500)
  })

  it("is the top of the frame's content, above the frame by as far as it is scrolled", () => {
    // An app shell's frame below a header 60 px high, scrolled 2000 px.
    const shell = { top: 60, bottom: 712, fixed: false, contentTop: -1940 }
    expect(pageTop({ scrollY: 0, frame: shell })).toBe(-1940)
    // A frame that is not fixed moves with the page, and its content with it.
    expect(pageTop({ scrollY: 300, frame: shell })).toBe(-2240)
  })

  it('moves the content of a fixed frame with the page, as a smooth-scroll wrapper does', () => {
    const wrapper = { top: 0, bottom: 768, fixed: true, contentTop: 0 }
    expect(pageTop({ scrollY: 1000, frame: wrapper })).toBe(-1000)
  })
})
