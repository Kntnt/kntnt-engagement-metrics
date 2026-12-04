import { describe, expect, it } from 'bun:test'
import { add, length, subtract } from './interval-set.js'

describe('add', () => {
  it('adds an interval to an empty set', () => {
    expect(add([], 0.2, 0.5)).toEqual([[0.2, 0.5]])
  })

  it('merges overlapping intervals', () => {
    expect(add([[0, 0.4]], 0.3, 0.7)).toEqual([[0, 0.7]])
  })

  it('merges adjacent intervals', () => {
    expect(add([[0, 0.5]], 0.5, 1)).toEqual([[0, 1]])
  })

  it('keeps disjoint intervals apart, sorted by start', () => {
    expect(add([[0.6, 1]], 0, 0.3)).toEqual([
      [0, 0.3],
      [0.6, 1],
    ])
  })

  it('merges an interval that bridges several others', () => {
    const set = add(add([], 0, 0.3), 0.6, 1)
    expect(add(set, 0.2, 0.7)).toEqual([[0, 1]])
  })

  it('clamps to the range 0–1', () => {
    expect(add([], -0.5, 1.5)).toEqual([[0, 1]])
  })

  it('ignores a degenerate interval', () => {
    expect(add([], 0.5, 0.5)).toEqual([])
    expect(add([], 0.8, 0.3)).toEqual([])
  })

  it('ignores NaN', () => {
    expect(add([], Number.NaN, 0.5)).toEqual([])
    expect(add([], 0, Number.NaN)).toEqual([])
  })

  it('leaves the given set unchanged', () => {
    const set: [number, number][] = [[0, 0.4]]
    add(set, 0.3, 0.7)
    expect(set).toEqual([[0, 0.4]])
  })

  // Crediting a budget a float hair short of an interval's letters ends a
  // hair short of its end. subtract() drops the rest as a sliver, so add()
  // must close it, or the element can never be credited in full.
  it('ends an interval that ends within a sliver of 1 at 1', () => {
    expect(add([], 0, 0.9999999999999999)).toEqual([[0, 1]])
    expect(add([], 0.5, 1 - 5e-10)).toEqual([[0.5, 1]])
    expect(subtract([[0, 1]], add([], 0, 54.99999999999999 / 55))).toEqual([])
  })

  it('starts an interval that starts within a sliver of 0 at 0', () => {
    expect(add([], 1e-16, 0.5)).toEqual([[0, 0.5]])
    expect(add([], 5e-10, 0.5)).toEqual([[0, 0.5]])
  })

  it('merges intervals whose gap is at most a sliver', () => {
    // Shares computed at different scroll offsets differ in the last bits.
    expect(add([[0, 0.3]], 0.30000000000000004, 0.6)).toEqual([[0, 0.6]])
    expect(add([[0.5, 0.8]], 0.2, 0.5 - 5e-10)).toEqual([[0.2, 0.8]])
    const set = add(add([], 0, 0.3), 0.6 + 5e-10, 0.9)
    expect(add(set, 0.3 + 5e-10, 0.6)).toEqual([[0, 0.9]])
  })

  it('keeps intervals apart whose gap is more than a sliver', () => {
    expect(add([[0, 0.3]], 0.3 + 1e-8, 0.6)).toEqual([
      [0, 0.3],
      [0.3 + 1e-8, 0.6],
    ])
    expect(add([], 1e-8, 1 - 1e-8)).toEqual([[1e-8, 1 - 1e-8]])
  })

  it('ignores a degenerate interval also within a sliver of an edge', () => {
    expect(add([], 1 - 1e-12, 1 - 1e-12)).toEqual([])
    expect(add([], 1e-12, 1e-12)).toEqual([])
  })
})

describe('subtract', () => {
  it('removes the overlap from the middle of an interval', () => {
    expect(subtract([[0, 1]], [[0.4, 0.6]])).toEqual([
      [0, 0.4],
      [0.6, 1],
    ])
  })

  it('removes the overlap from either end', () => {
    expect(subtract([[0.2, 0.8]], [[0, 0.5]])).toEqual([[0.5, 0.8]])
    expect(subtract([[0.2, 0.8]], [[0.5, 1]])).toEqual([[0.2, 0.5]])
  })

  it('removes several intervals from several intervals', () => {
    const from: [number, number][] = [
      [0, 0.3],
      [0.5, 1],
    ]
    const remove: [number, number][] = [
      [0.1, 0.2],
      [0.25, 0.6],
      [0.9, 1],
    ]
    expect(subtract(from, remove)).toEqual([
      [0, 0.1],
      [0.2, 0.25],
      [0.6, 0.9],
    ])
  })

  it('leaves everything when nothing overlaps', () => {
    expect(subtract([[0.5, 0.7]], [[0, 0.5]])).toEqual([[0.5, 0.7]])
  })

  it('leaves nothing when everything is removed', () => {
    expect(subtract([[0.2, 0.7]], [[0, 1]])).toEqual([])
  })

  // Shares computed at different scroll positions differ in the last bits.
  // A sliver that small is noise, not text, and must not keep the clock alive.
  it('drops slivers left by rounding', () => {
    expect(subtract([[0, 1 / 3]], [[0, 0.3333333333333]])).toEqual([])
  })
})

describe('length', () => {
  it('sums the lengths of the intervals', () => {
    expect(
      length([
        [0, 0.25],
        [0.5, 1],
      ]),
    ).toBeCloseTo(0.75)
  })

  it('is 0 for an empty set', () => {
    expect(length([])).toBe(0)
  })
})
