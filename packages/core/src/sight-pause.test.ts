import { describe, expect, it } from 'bun:test'
import { createSightPause, resumed, type SightPause, transitioned } from './sight-pause.js'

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
  it('is true when the first such transition starts, and when the last one ends', () => {
    const pause = createSightPause()
    expect(transitioned(pause, event('transitionrun', track), 0)).toBe(true)
    expect(transitioned(pause, event('transitionrun', button, 'scale'), 0)).toBe(false)
    expect(transitioned(pause, event('transitionend', track), 0)).toBe(false)
    expect(transitioned(pause, event('transitioncancel', button, 'scale'), 0)).toBe(true)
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
      expect(feed(pause, order).at(-1)).toBe(true)
      expect(pause.running.size).toBe(0)
    }
  })

  it('sets the guard 2 s after the first transition starts', () => {
    const pause = createSightPause()
    expect(pause.resumeAt).toBe(Number.POSITIVE_INFINITY)
    feed(pause, ['transitionrun'], track, 1000)
    feed(pause, ['transitionrun'], button, 1500)
    expect(pause.resumeAt).toBe(3000)
  })
})

describe('resumed', () => {
  it('forgets every transition, so that the end of one that still runs changes nothing', () => {
    const pause = createSightPause()
    feed(pause, ['transitionrun'])
    resumed(pause)
    expect(pause.running.size).toBe(0)
    expect(pause.resumeAt).toBe(Number.POSITIVE_INFINITY)
    expect(feed(pause, ['transitionend'])).toEqual([false])
  })
})
