import { describe, expect, it } from 'bun:test'
import {
  type ClockText,
  createClock,
  creditedLetters,
  type Moment,
  metrics,
  nextEvent,
  setLetters,
  settle,
} from './clock.js'

// 600 letters per minute is 10 letters per second, which keeps the arithmetic
// in these tests readable. The window is 1000 px high and the zone is all of
// it, unless a test says otherwise.
const speed = 600

/** An element whose letters are all rendered, unless `allLetters` says it has more. */
const text = (top: number, height: number, letters: number, allLetters = letters): ClockText => ({
  top,
  height,
  letters,
  allLetters,
  waiting: 0,
  credited: [],
  available: [],
})

const at = (seconds: number, moment: Partial<Moment> = {}): Moment => ({
  now: seconds * 1000,
  readingSpeed: speed,
  readingZone: [0, 1],
  visible: true,
  present: true,
  fastScrollUntil: 0,
  scrollY: 0,
  windowHeight: 1000,
  maxScroll: 5000,
  covered: [],
  ...moment,
})

/** A clock started at 0 s, settled once so that it knows what is in the zone. */
const started = (texts: ClockText[], moment: Partial<Moment> = {}) => {
  const clock = createClock(texts, 0)
  settle(clock, at(0, moment))
  return clock
}

const round = (value: number) => Math.round(value * 1e6) / 1e6

describe('settle', () => {
  it('credits an element from the top down', () => {
    const clock = started([text(0, 100, 100)])
    settle(clock, at(5))
    expect(clock.texts[0]?.credited).toEqual([[0, 0.5]])
    expect(metrics(clock)).toEqual({ readingTime: 5, readingRatio: 0.5, scrollDepth: 1 })
  })

  it('credits elements in document order', () => {
    const clock = started([text(0, 100, 100), text(100, 100, 100)])
    settle(clock, at(15))
    expect(clock.texts[0]?.credited).toEqual([[0, 1]])
    expect(clock.texts[1]?.credited).toEqual([[0, 0.5]])
  })

  it('credits only the part of an element that is in the zone', () => {
    // The element is 900–1100, so its upper half is in the window's 0–1000.
    const clock = started([text(900, 200, 100)])
    settle(clock, at(60))
    expect(clock.texts[0]?.credited).toEqual([[0, 0.5]])
    expect(metrics(clock).readingTime).toBe(5)
  })

  it('has nothing available in text above or below the zone', () => {
    // Scrolled 500 px down a long page, the zone is 100–800 in the window:
    // 600–1300 on the page. Only the middle element, 700–900, is in it.
    const clock = started([text(0, 200, 100), text(700, 200, 100), text(2000, 100, 100)], {
      scrollY: 500,
      readingZone: [0.1, 0.8],
    })
    expect(clock.texts.map(({ available }) => available)).toEqual([[], [[0, 1]], []])
    expect(nextEvent(clock, speed)).toBe(10_000)
    settle(clock, at(60, { scrollY: 500, readingZone: [0.1, 0.8] }))
    expect(clock.texts.map(({ credited }) => credited)).toEqual([[], [[0, 1]], []])
    expect(clock.stoppedBy).toBe('zone-empty')
  })

  it('stops when the zone runs out of text, however much time has passed', () => {
    const clock = started([text(0, 100, 100)])
    settle(clock, at(600))
    expect(clock.texts[0]?.credited).toEqual([[0, 1]])
    expect(metrics(clock).readingTime).toBe(10)
    expect(clock.stoppedBy).toBe('zone-empty')
  })

  it('never credits a letter twice', () => {
    const clock = started([text(0, 100, 100), text(3000, 100, 100)])
    settle(clock, at(10))
    // Scroll away, read the other element, and scroll back.
    settle(clock, at(10, { scrollY: 2500 }))
    settle(clock, at(30, { scrollY: 2500 }))
    settle(clock, at(30))
    settle(clock, at(90))
    expect(metrics(clock)).toMatchObject({ readingTime: 20, readingRatio: 1 })
    expect(clock.stoppedBy).toBe('zone-empty')
  })

  it('skips text already credited and credits what follows it', () => {
    const clock = started([text(0, 100, 100)], { scrollY: 2000 })
    clock.texts[0]?.credited.push([0, 0.5])
    settle(clock, at(0))
    settle(clock, at(2))
    expect(clock.texts[0]?.credited).toEqual([[0, 0.7]])
  })

  it('credits the zone of the previous settle for the time since then', () => {
    // The first element is in the window at 0, the second at 2000.
    const clock = started([text(0, 100, 100), text(2000, 100, 100)])
    settle(clock, at(5, { scrollY: 2000 }))
    expect(clock.texts[0]?.credited).toEqual([[0, 0.5]])
    expect(clock.texts[1]?.credited).toEqual([])
    settle(clock, at(8, { scrollY: 2000 }))
    expect(clock.texts[1]?.credited.map(([s, e]) => [s, round(e)])).toEqual([[0, 0.3]])
  })

  it('credits nothing while the page is hidden, and nothing for the hidden time', () => {
    const clock = started([text(0, 100, 100)], { visible: false })
    settle(clock, at(30, { visible: false }))
    expect(metrics(clock).readingTime).toBe(0)
    expect(clock.stoppedBy).toBe('hidden')
    settle(clock, at(30))
    settle(clock, at(32))
    expect(metrics(clock).readingTime).toBe(2)
    expect(clock.stoppedBy).toBeNull()
  })

  it('credits the time until the page was hidden', () => {
    const clock = started([text(0, 100, 100)])
    settle(clock, at(3, { visible: false }))
    settle(clock, at(60, { visible: false }))
    expect(metrics(clock).readingTime).toBe(3)
  })

  it('credits nothing while the visitor is absent, and nothing for that time', () => {
    const clock = started([text(0, 100, 100)])
    settle(clock, at(2, { present: false }))
    settle(clock, at(40, { present: false }))
    expect(clock.stoppedBy).toBe('absent')
    settle(clock, at(40))
    settle(clock, at(41))
    expect(metrics(clock).readingTime).toBe(3)
    expect(clock.stoppedBy).toBeNull()
  })

  it('credits nothing before fastScrollUntil, and runs again from then', () => {
    const clock = started([text(0, 100, 100)])
    // A fast scroll at 2 s: the clock ran until then.
    settle(clock, at(2, { fastScrollUntil: 2500 }))
    expect(clock.stoppedBy).toBe('fast-scroll')
    settle(clock, at(2.4, { fastScrollUntil: 2500 }))
    expect(metrics(clock).readingTime).toBe(2)
    settle(clock, at(2.5, { fastScrollUntil: 2500 }))
    expect(clock.stoppedBy).toBeNull()
    settle(clock, at(4.5, { fastScrollUntil: 2500 }))
    expect(metrics(clock).readingTime).toBe(4)
  })

  it('reports the first reason the clock is stopped', () => {
    const stoppedBy = (moment: Partial<Moment>, texts = [text(0, 100, 100)]) =>
      started(texts, { fastScrollUntil: 1000, present: false, visible: false, ...moment }).stoppedBy
    expect(stoppedBy({}, [])).toBe('no-text')
    expect(stoppedBy({})).toBe('hidden')
    expect(stoppedBy({ visible: true })).toBe('absent')
    expect(stoppedBy({ visible: true, present: true })).toBe('fast-scroll')
    expect(
      stoppedBy({ visible: true, present: true, fastScrollUntil: 0 }, [text(2000, 100, 100)]),
    ).toBe('zone-empty')
  })

  it('applies a change of reading speed from the settle that brings it', () => {
    const clock = started([text(0, 100, 1000)])
    settle(clock, at(10))
    settle(clock, at(20, { readingSpeed: 1200 }))
    expect(clock.credited).toBeCloseTo(300, 9)
    expect(metrics(clock).readingTime).toBe(20)
  })

  it('reports no-text, and zeros, when there is no text', () => {
    const clock = started([])
    settle(clock, at(60))
    expect(clock.stoppedBy).toBe('no-text')
    expect(metrics(clock)).toEqual({ readingTime: 0, readingRatio: 0, scrollDepth: 0 })
  })

  it('keeps the zone of the latest settle in window coordinates', () => {
    const clock = started([text(0, 100, 100)], { readingZone: [0.1, 0.8], scrollY: 500 })
    expect(clock.zone).toEqual([100, 800])
  })

  it('credits nothing under a covered strip, and the text there once uncovered', () => {
    // A header covers the top half of the element, 0–50 in the window.
    const clock = started([text(0, 100, 100)], { covered: [[0, 50]] })
    settle(clock, at(60, { covered: [[0, 50]] }))
    expect(clock.texts[0]?.credited).toEqual([[0.5, 1]])
    expect(metrics(clock).readingTime).toBe(5)
    expect(clock.stoppedBy).toBe('zone-empty')
    // The header is gone at 60 s.
    settle(clock, at(60))
    expect(clock.stoppedBy).toBeNull()
    settle(clock, at(62))
    expect(clock.texts[0]?.credited.map(([s, e]) => [s, round(e)])).toEqual([
      [0, 0.2],
      [0.5, 1],
    ])
  })
})

describe('nextEvent', () => {
  it('is when the text available in the zone runs out', () => {
    const clock = started([text(0, 100, 100), text(100, 100, 50)])
    expect(nextEvent(clock, speed)).toBe(15_000)
    settle(clock, at(4))
    expect(round(nextEvent(clock, speed))).toBe(11_000)
  })

  it('is the end of a fast scroll while one stops the clock', () => {
    const clock = started([text(0, 100, 100)])
    settle(clock, at(2, { fastScrollUntil: 2500 }))
    expect(nextEvent(clock, speed)).toBe(500)
  })

  it('is an event that comes only while the clock runs, if earlier', () => {
    const clock = started([text(0, 100, 100)])
    expect(nextEvent(clock, speed, 3000)).toBe(3000)
    expect(nextEvent(clock, speed, 20_000)).toBe(10_000)
    const fast = started([text(0, 100, 100)], { fastScrollUntil: 500 })
    expect(nextEvent(fast, speed, 300)).toBe(500)
  })

  it('never comes while the clock is stopped', () => {
    expect(nextEvent(started([text(0, 100, 100)], { visible: false }), speed, 3000)).toBe(
      Number.POSITIVE_INFINITY,
    )
    expect(nextEvent(started([text(2000, 100, 100)]), speed)).toBe(Number.POSITIVE_INFINITY)
    expect(nextEvent(started([text(0, 100, 100)], { present: false }), speed)).toBe(
      Number.POSITIVE_INFINITY,
    )
  })

  it('is a milestone of the running clock when that comes before the text runs out', () => {
    const clock = started([text(0, 100, 100)])
    expect(nextEvent(clock, speed, 4000)).toBe(4000)
    expect(nextEvent(clock, speed, 12_000)).toBe(10_000)
    const stopped = started([text(0, 100, 100)], { visible: false })
    expect(nextEvent(stopped, speed, 4000)).toBe(Number.POSITIVE_INFINITY)
  })

  it('is the next covered-text check while the clock runs, if earlier', () => {
    const clock = started([text(0, 100, 100)])
    expect(nextEvent(clock, speed, 4000, 3000)).toBe(3000)
    expect(nextEvent(clock, speed, 4000, 5000)).toBe(4000)
    expect(nextEvent(clock, speed, Number.POSITIVE_INFINITY, 12_000)).toBe(10_000)
  })

  describe('while covered text is all that stops the clock', () => {
    // A dialog with a backdrop over the whole window covers all the text in
    // the zone. Nothing on the page tells the core when it closes.
    const dialog: [number, number][] = [[0, 1000]]

    it('is the next covered-text check, not a milestone', () => {
      const clock = started([text(0, 100, 100)], { covered: dialog })
      expect(clock.stoppedBy).toBe('zone-empty')
      expect(nextEvent(clock, speed, 2000, 3000)).toBe(3000)
    })

    it('is the next check also when the visitor has read the text beside what covers the rest', () => {
      // A banner covers the bottom half of the element, and the top half has
      // been read.
      const clock = started([text(0, 100, 100)], { covered: [[50, 1000]] })
      settle(clock, at(60, { covered: [[50, 1000]] }))
      expect(clock.stoppedBy).toBe('zone-empty')
      expect(nextEvent(clock, speed, 2000, 3000)).toBe(3000)
    })

    it('never comes while the page is hidden or the visitor is absent', () => {
      for (const moment of [{ visible: false }, { present: false }]) {
        const clock = started([text(0, 100, 100)], { covered: dialog, ...moment })
        expect(nextEvent(clock, speed, 2000, 3000)).toBe(Number.POSITIVE_INFINITY)
      }
    })

    it('is the end of a fast scroll while one stops the clock as well', () => {
      const clock = started([text(0, 100, 100)], { covered: dialog, fastScrollUntil: 500 })
      expect(nextEvent(clock, speed, 2000, 3000)).toBe(500)
    })
  })

  it('never comes while the zone holds no uncredited text, covered or not', () => {
    // Text below the zone, under a banner at the bottom of the window.
    const below = started([text(2000, 100, 100)], { covered: [[900, 1000]] })
    expect(nextEvent(below, speed, 2000, 3000)).toBe(Number.POSITIVE_INFINITY)
    // Text read in full, then covered by a dialog.
    const read = started([text(0, 100, 100)])
    settle(read, at(60, { covered: [[0, 1000]] }))
    expect(read.stoppedBy).toBe('zone-empty')
    expect(nextEvent(read, speed, 2000, 3000)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('scroll depth', () => {
  // 100 letters each at 0–500, 800–1200 and 1500–1600.
  const page = () => [text(0, 500, 100), text(800, 400, 100), text(1500, 100, 100)]

  it('counts the letters above the lowest point seen', () => {
    // The window's bottom is at 1000, halfway through the second element.
    expect(metrics(started(page())).scrollDepth).toBe(0.5)
  })

  it('keeps the lowest point seen when the page scrolls back up', () => {
    const clock = started(page())
    settle(clock, at(0, { scrollY: 300 }))
    expect(round(metrics(clock).scrollDepth)).toBe(round(2 / 3))
    settle(clock, at(0, { scrollY: 0 }))
    expect(round(metrics(clock).scrollDepth)).toBe(round(2 / 3))
  })

  it('is 1 at once on a page that cannot scroll', () => {
    const clock = started([text(100, 300, 100), text(500, 200, 100)], { maxScroll: 0 })
    expect(metrics(clock).scrollDepth).toBe(1)
  })

  it('leaves text of height 0, which is not rendered, out of both sides', () => {
    // Above the lowest point, at 1000, are the first element and one of
    // height 0; below it, another of height 0 and the last element. Only
    // the two rendered elements count, and one of them is above.
    const texts = [text(0, 500, 100), text(600, 0, 100), text(1500, 0, 300), text(2000, 100, 100)]
    expect(metrics(started(texts)).scrollDepth).toBe(0.5)
  })

  it('counts the rendered letters of each element, not all its letters', () => {
    // The first element, above the lowest point at 1000, renders 50 of its
    // 150 letters; the second, below it, all of its 100.
    const texts = [text(0, 500, 50, 150), text(1500, 100, 100)]
    expect(metrics(started(texts)).scrollDepth).toBe(1 / 3)
  })

  it('is 0 while no text is rendered', () => {
    expect(metrics(started([text(0, 0, 100), text(2000, 0, 100)])).scrollDepth).toBe(0)
  })
})

describe('setLetters', () => {
  // A list item with a question of 21 letters and an answer of 516 that
  // opens below it, from the example in #34.
  const item = (letters: number) => text(0, 100, letters, 537)

  /** The letters an element has credited, shown or waiting. */
  const allCredited = (text: ClockText) => creditedLetters(text) + text.waiting

  it('keeps the credit when a part opens, at the top, and the part starts uncredited', () => {
    const question = item(21)
    question.credited = [[0, 1]]
    setLetters(question, 537)
    expect(question.letters).toBe(537)
    expect(question.credited).toEqual([[0, 21 / 537]])
    expect(question.waiting).toBe(0)
  })

  it('places credit from anywhere in the element at its top', () => {
    const paragraph = text(0, 100, 100, 200)
    paragraph.credited = [[0.5, 1]]
    setLetters(paragraph, 200)
    expect(paragraph.credited).toEqual([[0, 0.25]])
  })

  it('keeps the credit of a part that is hidden waiting, and shows it again when the part opens', () => {
    const answered = item(537)
    answered.credited = [[0, 1]]
    setLetters(answered, 21)
    expect(answered.credited).toEqual([[0, 1]])
    expect(answered.waiting).toBe(516)
    setLetters(answered, 537)
    expect(answered.credited).toEqual([[0, 1]])
    expect(answered.waiting).toBe(0)
  })

  it('keeps the credit waiting while no letter is rendered', () => {
    const hidden = item(21)
    hidden.credited = [[0, 1]]
    setLetters(hidden, 0)
    expect(hidden.credited).toEqual([])
    expect(hidden.waiting).toBe(21)
    setLetters(hidden, 21)
    expect(hidden.credited).toEqual([[0, 1]])
    expect(hidden.waiting).toBe(0)
  })

  it('changes nothing while the letters stay the same', () => {
    const paragraph = text(0, 100, 100)
    paragraph.credited = [[0.5, 1]]
    setLetters(paragraph, 100)
    expect(paragraph.credited).toEqual([[0.5, 1]])
  })

  it('never credits an element more letters than it has', () => {
    // Found again by rescan() after text was taken out of it, an element can
    // carry more credit than it has letters.
    const shrunk = text(0, 100, 20, 30)
    shrunk.credited = [[0, 1]]
    shrunk.waiting = 25
    setLetters(shrunk, 20)
    expect(shrunk.credited).toEqual([[0, 1]])
    expect(shrunk.waiting).toBe(10)
  })

  it('credits an element in full when its credit comes back a float hair short of its letters', () => {
    // 15 credited letters of 22 are 15 / 22 × 22 = 14.999999999999998 letters
    // when a part of 7 opens and closes again.
    const paragraph = text(0, 100, 15, 22)
    paragraph.credited = [[0, 1]]
    setLetters(paragraph, 22)
    setLetters(paragraph, 15)
    expect(paragraph.credited).toEqual([[0, 1]])
  })

  it('never credits a letter twice as parts open, close and open again', () => {
    // The question is credited, the answer opened and partly credited,
    // closed, and opened again.
    const clock = started([item(21)])
    const [question] = clock.texts as [ClockText]
    settle(clock, at(60))
    expect(allCredited(question)).toBe(21)
    setLetters(question, 537)
    settle(clock, at(60))
    settle(clock, at(70))
    expect(round(allCredited(question))).toBe(121)
    setLetters(question, 21)
    settle(clock, at(70))
    expect(clock.stoppedBy).toBe('zone-empty')
    settle(clock, at(80))
    expect(round(allCredited(question))).toBe(121)
    setLetters(question, 537)
    expect(question.credited.map(([s, e]) => [s, round(e)])).toEqual([[0, round(121 / 537)]])
    settle(clock, at(80))
    settle(clock, at(600))
    expect(round(allCredited(question))).toBe(537)
    expect(round(clock.credited)).toBe(537)
    expect(round(metrics(clock).readingTime)).toBe(53.7)
  })
})

describe('the reading ratio', () => {
  it('is the credited letters of rendered text of the rendered letters', () => {
    // 50 of the first element's 100 letters are rendered, and are credited.
    // The other 50 count on neither side.
    const clock = started([text(0, 100, 50, 100), text(100, 100, 100)])
    settle(clock, at(10))
    expect(metrics(clock).readingRatio).toBe(100 / 150)
  })

  it('never exceeds 1 when credited text is hidden', () => {
    // A list item of 537 letters, all credited, whose answer of 516 is closed:
    // its 21 rendered letters are credited, and the rest of its credit waits.
    const clock = started([text(0, 100, 537), text(100, 100, 100)])
    settle(clock, at(53.7))
    const [item] = clock.texts as [ClockText]
    setLetters(item, 21)
    settle(clock, at(53.7))
    expect(metrics(clock).readingRatio).toBe(21 / 121)
    settle(clock, at(600))
    expect(metrics(clock).readingRatio).toBe(1)
  })

  it('falls when text opens, and comes back to 1 as it is credited', () => {
    const clock = started([text(0, 100, 21, 537)])
    settle(clock, at(60))
    expect(metrics(clock).readingRatio).toBe(1)
    const [item] = clock.texts as [ClockText]
    setLetters(item, 537)
    settle(clock, at(60))
    expect(metrics(clock).readingRatio).toBe(21 / 537)
    settle(clock, at(600))
    expect(metrics(clock).readingRatio).toBe(1)
  })

  it('reaches exactly 1 when a budget a float hair short of the text credits it', () => {
    // The timer is set for when the 55 letters run out, at 5500 ms, and at
    // 600 letters per minute those 5500 ms credit 54.99999999999999 letters.
    const clock = started([text(0, 100, 55)])
    settle(clock, at(5.5))
    settle(clock, at(600))
    const [paragraph] = clock.texts as [ClockText]
    expect(paragraph.credited).toEqual([[0, 1]])
    expect(paragraph.available).toEqual([])
    expect(clock.available).toBe(0)
    expect(clock.stoppedBy).toBe('zone-empty')
    expect(metrics(clock).readingRatio).toBe(1)
  })

  it('is 0 while no letter is rendered, also with credit waiting', () => {
    const clock = started([text(0, 100, 21, 537)])
    settle(clock, at(60))
    const [item] = clock.texts as [ClockText]
    setLetters(item, 0)
    settle(clock, at(60))
    expect(metrics(clock).readingRatio).toBe(0)
  })
})
