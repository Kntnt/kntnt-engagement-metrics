import { describe, expect, it } from 'bun:test'
import {
  coverageChecked,
  createScroll,
  releaseCheckAt,
  type Scroll,
  scrollEndChecks,
  scrollEnded,
  scrolled,
} from './scroll.js'

// Settings for these tests: fast from 50 px/s, averaged over 200 ms,
// released 500 ms after the last fast sample.
const settings = { scrollSpeed: 50, scrollAverage: 200, scrollRelease: 500 }

/** Feeds scroll events `[ms, scrollY]` and returns what each one decided. */
const feed = (scroll: Scroll, events: [number, number][]) =>
  events.map(([now, y]) => scrolled(scroll, now, y, settings))

describe('scrolled', () => {
  it('decides nothing before scrollAverage has passed since the sample', () => {
    const scroll = createScroll(false)
    // The first event only takes the sample. The jumps that follow are fast,
    // but too soon to be averaged.
    expect(
      feed(scroll, [
        [1000, 0],
        [1100, 500],
        [1199, 2000],
      ]),
    ).toEqual([false, false, false])
    expect(scroll.fastScrollUntil).toBe(0)
  })

  it('stops the clock until scrollRelease after a sample at or above scrollSpeed', () => {
    const scroll = createScroll(false)
    // 10 px in 200 ms is exactly 50 px/s.
    expect(
      feed(scroll, [
        [1000, 0],
        [1200, 10],
      ]),
    ).toEqual([false, true])
    expect(scroll.fastScrollUntil).toBe(1700)
  })

  it('measures the speed in either direction', () => {
    const scroll = createScroll(false)
    feed(scroll, [
      [1000, 3000],
      [1250, 2000],
    ])
    expect(scroll.fastScrollUntil).toBe(1750)
  })

  it('extends the stop with every later fast sample', () => {
    const scroll = createScroll(false)
    feed(scroll, [
      [0, 0],
      [200, 100],
      [300, 200],
      [400, 300],
      [500, 400],
      [600, 500],
    ])
    // Samples at 200, 400 and 600, each measured from the one before.
    expect(scroll.fastScrollUntil).toBe(1100)
  })

  it('settles at every sample of a slow scroll, and never stops the clock', () => {
    const scroll = createScroll(false)
    // 20 px/s, an event every 50 ms.
    const events = Array.from({ length: 41 }, (_, i): [number, number] => [i * 50, i])
    const decisions = feed(scroll, events)
    expect(decisions.filter(Boolean)).toHaveLength(10)
    expect(decisions.slice(0, 5)).toEqual([false, false, false, false, true])
    expect(scroll.fastScrollUntil).toBe(0)
  })

  it('averages over the whole time since the sample', () => {
    const scroll = createScroll(false)
    // 100 px at once, but 5 s after the sample: 20 px/s.
    feed(scroll, [
      [0, 0],
      [5000, 100],
    ])
    expect(scroll.fastScrollUntil).toBe(0)
    // Fast again, measured from the sample at 5000.
    feed(scroll, [[5200, 200]])
    expect(scroll.fastScrollUntil).toBe(5700)
  })
})

describe('the end of a scroll', () => {
  it('is left to the scrollend event where the browser has it', () => {
    const scroll = createScroll(false)
    feed(scroll, [
      [0, 0],
      [50, 1],
      [100, 2],
    ])
    expect(scrollEnded(scroll, 10_000)).toBe(false)
  })

  it('is otherwise 150 ms without a scroll event', () => {
    const scroll = createScroll(true)
    // The event that begins a scroll settles, so that the fallback's timer
    // is set, even though it only takes the first sample.
    expect(
      feed(scroll, [
        [0, 0],
        [50, 1],
        [100, 2],
      ]),
    ).toEqual([true, false, false])
    expect(scroll.ends).toBe(250)
    expect(scrollEnded(scroll, 249)).toBe(false)
    expect(scrollEnded(scroll, 250)).toBe(true)
    // It ends once.
    expect(scrollEnded(scroll, 1000)).toBe(false)
  })

  it('is moved by every scroll event', () => {
    const scroll = createScroll(true)
    feed(scroll, [
      [0, 0],
      [140, 1],
    ])
    expect(scrollEnded(scroll, 150)).toBe(false)
    expect(scrollEnded(scroll, 290)).toBe(true)
  })

  it('lets the next scroll begin with a settle, even between samples', () => {
    const scroll = createScroll(true)
    feed(scroll, [
      [0, 0],
      [200, 1],
    ])
    expect(scrollEnded(scroll, 350)).toBe(true)
    // 180 ms after the latest sample: too soon for another.
    expect(
      feed(scroll, [
        [380, 2],
        [390, 3],
      ]),
    ).toEqual([true, false])
  })
})

describe('the check at the end of a scroll', () => {
  it('runs at once while no fast scroll stops the clock', () => {
    const scroll = createScroll(false)
    expect(scrollEndChecks(scroll, 1000)).toBe(true)
    expect(releaseCheckAt(scroll)).toBe(Number.POSITIVE_INFINITY)
  })

  it('waits for the release while a fast scroll stops the clock', () => {
    const scroll = createScroll(false)
    // 10 px in 200 ms is 50 px/s, fast: the clock stops until 1700 ms.
    feed(scroll, [
      [1000, 0],
      [1200, 10],
    ])
    expect(scrollEndChecks(scroll, 1500)).toBe(false)
    expect(scrollEndChecks(scroll, 1600)).toBe(false)
    expect(releaseCheckAt(scroll)).toBe(1700)
    // Every later fast sample moves the release, and the check with it.
    feed(scroll, [[1400, 30]])
    expect(releaseCheckAt(scroll)).toBe(1900)
  })

  it('runs at once from the release on', () => {
    const scroll = createScroll(false)
    feed(scroll, [
      [1000, 0],
      [1200, 10],
    ])
    expect(scrollEndChecks(scroll, 1700)).toBe(true)
    expect(releaseCheckAt(scroll)).toBe(Number.POSITIVE_INFINITY)
  })

  it('waits no more once any check for covered text has run', () => {
    const scroll = createScroll(false)
    feed(scroll, [
      [1000, 0],
      [1200, 10],
    ])
    scrollEndChecks(scroll, 1500)
    coverageChecked(scroll)
    expect(releaseCheckAt(scroll)).toBe(Number.POSITIVE_INFINITY)
  })
})
