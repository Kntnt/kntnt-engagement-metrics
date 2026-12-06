import { describe, expect, it } from 'bun:test'
import {
  createSightPause,
  reported,
  resumeAt,
  resumed,
  type SightPause,
  transitioned,
} from './sight-pause.js'

// Two elements that run transitions, such as a carousel's track and a button.
const track = new EventTarget()
const button = new EventTarget()

/** A transition event of `propertyName` on `target`, as the browser sends it. */
const event = (type: string, target: EventTarget, propertyName = 'transform') =>
  ({ type, target, propertyName }) as unknown as TransitionEvent

/** Notes the events of `types` on `target` at `now`, and returns what each decided. */
const feed = (pause: SightPause, types: string[], target = track, now = 0) =>
  types.map((type) => transitioned(pause, event(type, target), now))

describe('transitioned', () => {
  it('pauses sight when the first such transition starts, and only then', () => {
    const pause = createSightPause()
    expect(transitioned(pause, event('transitionrun', track), 0)).toBe(true)
    expect(transitioned(pause, event('transitionrun', button, 'scale'), 0)).toBe(false)
    expect(transitioned(pause, event('transitionend', track), 0)).toBe(false)
    expect(pause.paused).toBe(true)
    expect(transitioned(pause, event('transitioncancel', button, 'scale'), 0)).toBe(false)
    expect(pause.running.size).toBe(0)
  })

  it('counts transform, translate, rotate and scale, and no other property', () => {
    for (const property of ['transform', 'translate', 'rotate', 'scale']) {
      const pause = createSightPause()
      expect(transitioned(pause, event('transitionrun', track, property), 0)).toBe(true)
    }
    const pause = createSightPause()
    for (const property of ['opacity', 'left', 'height', 'background-color']) {
      expect(transitioned(pause, event('transitionrun', track, property), 0)).toBe(false)
    }
    expect(pause.running.size).toBe(0)
  })

  it('ignores an end with no start, as of a transition that began before the core started', () => {
    const pause = createSightPause()
    expect(feed(pause, ['transitionend'])).toEqual([false])
    expect(pause.running.size).toBe(0)
    // Nor does it end what another element runs.
    feed(pause, ['transitionrun'], button)
    expect(feed(pause, ['transitionend'])).toEqual([false])
    expect(pause.running.size).toBe(1)
  })

  it('ends a transition run again on the same element when the new one ends, in either order', () => {
    // A transition reversed halfway is cancelled and runs again, and the
    // new start may come before or after the cancel.
    for (const order of [
      ['transitionrun', 'transitioncancel', 'transitionrun', 'transitionend'],
      ['transitionrun', 'transitionrun', 'transitioncancel', 'transitionend'],
    ]) {
      const pause = createSightPause()
      feed(pause, order)
      expect(pause.running.size).toBe(0)
    }
  })
})

describe('resumeAt', () => {
  it('is never while sight is observed', () => {
    expect(resumeAt(createSightPause())).toBe(Number.POSITIVE_INFINITY)
  })

  it("is the guard's time, 2 s after the pause began, while a transition runs", () => {
    const pause = createSightPause()
    feed(pause, ['transitionrun'], track, 1000)
    feed(pause, ['transitionrun'], button, 1500)
    expect(resumeAt(pause)).toBe(3000)
  })

  it('is at once when the last transition has ended', () => {
    const pause = createSightPause()
    feed(pause, ['transitionrun'], track, 1000)
    feed(pause, ['transitionend'], track, 1300)
    expect(resumeAt(pause)).toBeLessThanOrEqual(1300)
  })

  it('stays the guard while a transition is restarted, its cancel and new run in either order', () => {
    // A transition restarted while it runs, as on an element that follows
    // the pointer, is cancelled and runs again in the same frame.
    const pause = createSightPause()
    feed(pause, ['transitionrun'], track, 0)
    expect(feed(pause, ['transitioncancel', 'transitionrun'], track, 500)).toEqual([false, false])
    expect(feed(pause, ['transitionrun', 'transitioncancel'], track, 600)).toEqual([false, false])
    expect(pause.paused).toBe(true)
    expect(resumeAt(pause)).toBe(2000)
  })
})

describe('resumed', () => {
  it('forgets every transition, so that the end of one that still runs changes nothing', () => {
    const pause = createSightPause()
    feed(pause, ['transitionrun'])
    resumed(pause)
    expect(pause.paused).toBe(false)
    expect(pause.running.size).toBe(0)
    expect(resumeAt(pause)).toBe(Number.POSITIVE_INFINITY)
    expect(feed(pause, ['transitionend'])).toEqual([false])
  })

  it('lets the end of a forgotten transition change nothing when it is restarted, in either order', () => {
    for (const order of [
      ['transitioncancel', 'transitionrun'],
      ['transitionrun', 'transitioncancel'],
    ]) {
      const pause = createSightPause()
      feed(pause, ['transitionrun'])
      resumed(pause)
      feed(pause, order)
      expect(pause.running.size).toBe(1)
      // The new one's own end ends it.
      feed(pause, ['transitionend'])
      expect(pause.running.size).toBe(0)
    }
  })
})

describe('reported', () => {
  it('keeps the start of a pause until the observer reports after it', () => {
    // Paused at 0, observed again by the guard at 2000. A transition that
    // starts before the observer has reported does not pause it again, so
    // that the observer observes for real before the next pause.
    const pause = createSightPause()
    feed(pause, ['transitionrun'], track, 0)
    resumed(pause)
    expect(feed(pause, ['transitionrun'], track, 2016)).toEqual([false])
    expect(pause.paused).toBe(false)
    // The first report pauses it again, from then.
    expect(reported(pause, 2030)).toBe(true)
    expect(pause.paused).toBe(true)
    expect(resumeAt(pause)).toBe(4030)
  })

  it('ends the pause for good when no transition runs', () => {
    const pause = createSightPause()
    feed(pause, ['transitionrun', 'transitionend'], track, 0)
    resumed(pause)
    expect(reported(pause, 50)).toBe(false)
    expect(pause.paused).toBe(false)
    // The next transition pauses at once, with a guard of its own.
    expect(feed(pause, ['transitionrun'], track, 500)).toEqual([true])
    expect(resumeAt(pause)).toBe(2500)
  })

  it('changes nothing while sight is observed with no pause behind it, or is paused', () => {
    const pause = createSightPause()
    expect(reported(pause, 0)).toBe(false)
    expect(pause.paused).toBe(false)
    // A report queued before the pause began does not end it.
    feed(pause, ['transitionrun'], track, 100)
    expect(reported(pause, 120)).toBe(false)
    expect(pause.paused).toBe(true)
    expect(resumeAt(pause)).toBe(2100)
  })
})
