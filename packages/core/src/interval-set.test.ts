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
