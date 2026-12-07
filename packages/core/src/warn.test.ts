import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { guard, takeCaught } from './warn.js'

let warn: ReturnType<typeof spyOn>

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
})

describe('guard', () => {
  it('runs the function with its arguments', () => {
    const seen: unknown[] = []
    guard((a: number, b: string) => {
      seen.push(a, b)
    })(1, 'two')
    expect(seen).toEqual([1, 'two'])
    expect(warn).not.toHaveBeenCalled()
    expect(takeCaught()).toBe(false)
  })

  it('throws nothing, and warns of the first error only', () => {
    const first = new Error('first')
    const failing = (error: Error) =>
      guard(() => {
        throw error
      })
    expect(() => failing(first)()).not.toThrow()
    expect(() => failing(new Error('second'))()).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Kntnt Engagement Metrics: unexpected error:', first)
    // Asked whether it caught one, it tells, and warns again of the next.
    expect(takeCaught()).toBe(true)
    expect(takeCaught()).toBe(false)
    failing(new Error('third'))()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(takeCaught()).toBe(true)
  })

  it('warns of an error that cannot be put in a string', () => {
    guard(() => {
      throw Symbol('odd')
    })()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(takeCaught()).toBe(true)
  })
})
