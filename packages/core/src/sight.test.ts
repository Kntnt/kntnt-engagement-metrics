import { describe, expect, it } from 'bun:test'
import { inSight, pageTop, type Sight, sightChanged, sightOf, slides } from './sight.js'
import type { View } from './zone.js'

// A carousel narrower than the window, as in carousel.html at 1024 px: the
// carousel clips its slides sideways to 172–852, and each slide is as wide
// as the carousel. The slides lie 191–411 px from the window's top.

/** A rect in window coordinates, as an observer entry gives it. */
const rect = (left: number, width: number, top = 191, height = 220) => ({
  left,
  right: left + width,
  width,
  top,
  bottom: top + height,
  height,
})

/** No rect: what the observer gives where nothing of the box shows. */
const none = rect(0, 0, 0, 0)

/** An observer entry for a box and the part of it that shows. */
const entry = (box: ReturnType<typeof rect>, seen = none) =>
  ({ boundingClientRect: box, intersectionRect: seen }) as unknown as IntersectionObserverEntry

/** A slide as the latest measurement found it: in the carousel's space, shown or not. */
const slide = (shows: boolean): Sight => ({ space: [172, 852], size: 680, shows })

const view: View = { scrollY: 0, windowHeight: 768, maxScroll: 0 }

describe('inSight', () => {
  it('is true when more than half of the box shows', () => {
    expect(inSight(rect(444, 680), 408, 680, 0)).toBe(true)
    expect(inSight(rect(580, 680), 272, 680, 0)).toBe(false)
    // Exactly half is not more than half.
    expect(inSight(rect(512, 680), 340, 680, 0)).toBe(false)
  })

  it('is true for a box wider than its space that fills more than half of it', () => {
    // A paragraph of 1400 px, centred in a window of 1024 px.
    expect(inSight(rect(-188, 1400), 1024, 1024, 0)).toBe(true)
    expect(inSight(rect(600, 1400), 424, 1024, 0)).toBe(false)
  })

  it('is true for a box with no width, which has nothing to cut', () => {
    expect(inSight(rect(-9999, 0), 0, 1024, 0)).toBe(true)
  })

  it('is false for a box entirely above the top of the page', () => {
    // The window is scrolled 500 px, so the page's top is at -500.
    expect(inSight(rect(172, 300, -10_200, 40), 300, 1024, -500)).toBe(false)
    expect(inSight(rect(172, 300, -520, 40), 300, 1024, -500)).toBe(true)
  })
})

describe('sightOf', () => {
  it('notes a slide in the space its carousel leaves, shown when more than half of it is', () => {
    const carousel: [number, number] = [172, 852]
    const space = { space: carousel, size: 680 }
    expect(sightOf(rect(172, 680), carousel, 1024, 0)).toEqual({ ...space, shows: true })
    expect(sightOf(rect(852, 680), carousel, 1024, 0)).toEqual({ ...space, shows: false })
  })

  it('takes the window for the space where nothing clips the box sideways', () => {
    // A paragraph of 1400 px, centred in a window of 1024 px.
    expect(sightOf(rect(-188, 1400), [-Infinity, Infinity], 1024, 0)).toEqual({
      space: [0, 1024],
      size: 1024,
      shows: true,
    })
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

describe('sightChanged', () => {
  it('is false for a box that keeps its place sideways, as when the window scrolls', () => {
    // The shown slide, scrolled out of the window's top or bottom, or in it.
    const scrolled = { ...view, scrollY: 1000 }
    expect(sightChanged(entry(rect(172, 680, -400)), slide(true), scrolled)).toBe(false)
    expect(sightChanged(entry(rect(172, 680, 900)), slide(true), view)).toBe(false)
    expect(sightChanged(entry(rect(172, 680), rect(172, 680)), slide(true), view)).toBe(false)
    // A hidden slide beside it.
    expect(sightChanged(entry(rect(852, 680, 900)), slide(false), view)).toBe(false)
  })

  it('is true for a slide that crosses half of its width, either way', () => {
    // 60 % of the second slide in, and 40 % of the first.
    expect(sightChanged(entry(rect(444, 680), rect(444, 408)), slide(false), view)).toBe(true)
    expect(sightChanged(entry(rect(-236, 680), rect(172, 272)), slide(true), view)).toBe(true)
    // 40 % of the second slide in, which still does not show.
    expect(sightChanged(entry(rect(580, 680), rect(580, 272)), slide(false), view)).toBe(false)
  })

  it('is true for a slide that touches the carousel’s edge after it showed', () => {
    // The observer gives a rect of no width beside the clip.
    const touching = { ...rect(852, 0), height: 220 }
    expect(sightChanged(entry(rect(852, 680), touching), slide(true), view)).toBe(true)
  })

  it('compares a box clipped away from top to bottom with the space as last measured', () => {
    // The shown slide inside a fold, or scrolled out of the page's frame:
    // still in its place sideways.
    expect(sightChanged(entry(rect(172, 680)), slide(true), view)).toBe(false)
    // A slide moved out of the carousel while clipped away.
    expect(sightChanged(entry(rect(-508, 680)), slide(true), view)).toBe(true)
  })

  it('takes a box wider than its space to show when it fills more than half of the space', () => {
    const wide: Sight = { space: [0, 1024], size: 1024, shows: true }
    expect(sightChanged(entry(rect(-188, 1400), rect(0, 1024)), wide, view)).toBe(false)
  })

  it('is true for a box that moves out of a space no longer where it was measured', () => {
    // A panel that waited beside the window has no space in it, and shows
    // as soon as anything of it is in sight, so that it is measured again.
    const waiting: Sight = { space: [1024, 1024], size: 0, shows: false }
    expect(sightChanged(entry(rect(1000, 280), rect(1000, 24)), waiting, view)).toBe(true)
  })

  it('is false for text above the top of the page that stays there', () => {
    const above: Sight = { space: [0, 1024], size: 1024, shows: false }
    const box = rect(172, 300, -10_000, 40)
    expect(sightChanged(entry(box, box), above, view)).toBe(false)
    // Inside the page's frame, scrolled 12000 px, text scrolled up in it lies
    // above the window's top, but below the top of the frame's content, to
    // which the frame can scroll back.
    const scrolled: View = {
      ...view,
      frame: { top: 0, bottom: 768, fixed: false, contentTop: -12_000 },
    }
    expect(sightChanged(entry(box, box), { ...above, shows: true }, scrolled)).toBe(false)
  })

  it('tells nothing of a box with no size, or one the latest measurement did not look at', () => {
    expect(sightChanged(entry(none), slide(true), view)).toBe(false)
    expect(sightChanged(entry(rect(172, 680, 191, 0)), slide(true), view)).toBe(false)
    expect(sightChanged(entry(rect(-9999, 680), rect(0, 0)), undefined, view)).toBe(false)
  })
})

describe('slides', () => {
  // The transitions that run now and move a box by a transform, counted by
  // element, as the measurer keeps them.
  const track = document.createElement('div')
  const button = document.createElement('button')
  const event = (type: string, target: EventTarget, propertyName = 'transform') =>
    ({ type, target, propertyName }) as unknown as TransitionEvent

  it('is true when the first such transition starts, and when the last one ends', () => {
    const running = new Map<EventTarget, number>()
    expect(slides(running, event('transitionrun', track))).toBe(true)
    expect(slides(running, event('transitionrun', button, 'scale'))).toBe(false)
    expect(slides(running, event('transitionend', track))).toBe(false)
    expect(slides(running, event('transitioncancel', button, 'scale'))).toBe(true)
    expect(running.size).toBe(0)
  })

  it('counts transform, translate, rotate and scale, and no other property', () => {
    for (const property of ['transform', 'translate', 'rotate', 'scale']) {
      const running = new Map<EventTarget, number>()
      expect(slides(running, event('transitionrun', track, property))).toBe(true)
    }
    const running = new Map<EventTarget, number>()
    for (const property of ['opacity', 'left', 'height', 'background-color']) {
      expect(slides(running, event('transitionrun', track, property))).toBe(false)
    }
    expect(running.size).toBe(0)
  })

  it('ignores an end with no start, as of a transition that began before the core started', () => {
    const running = new Map<EventTarget, number>()
    expect(slides(running, event('transitionend', track))).toBe(false)
    expect(running.size).toBe(0)
    // Nor does it end what another element runs.
    slides(running, event('transitionrun', button))
    expect(slides(running, event('transitionend', track))).toBe(false)
    expect(running.size).toBe(1)
  })

  it('ends a transition run again on the same element when the new one ends, in either order', () => {
    // A transition reversed halfway is cancelled and runs again, and the
    // new start may come before or after the cancel.
    for (const order of [
      ['transitionrun', 'transitioncancel', 'transitionrun', 'transitionend'],
      ['transitionrun', 'transitionrun', 'transitioncancel', 'transitionend'],
    ]) {
      const running = new Map<EventTarget, number>()
      const changes = order.map((type) => slides(running, event(type, track)))
      expect(changes.at(-1)).toBe(true)
      expect(running.size).toBe(0)
    }
  })
})
