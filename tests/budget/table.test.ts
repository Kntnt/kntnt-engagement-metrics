import { describe, expect, it } from 'bun:test'
import { median, row, table, unmeasured } from './table.js'

describe('median', () => {
  it('is the middle value of an odd number of runs, in any order', () => {
    expect(median([12.5, 3, 7])).toBe(7)
  })

  it('is the mean of the two middle values of an even number of runs', () => {
    expect(median([10, 2, 4, 30])).toBe(7)
  })
})

describe('row', () => {
  it("holds the medians of a scenario's runs with and without the library, and their difference", () => {
    const idle = row('idle', { withLibrary: [12, 30, 9], withoutLibrary: [4, 2, 3] }, 10)
    expect(idle).toEqual({
      scenario: 'idle',
      withLibrary: 12,
      withoutLibrary: 3,
      difference: 9,
      limit: 10,
      runs: 3,
    })
  })

  it('has no limit unless the scenario has one', () => {
    expect(row('load', { withLibrary: [5], withoutLibrary: [4] }).limit).toBeNull()
  })
})

describe('table', () => {
  it("prints the rows in the scenarios' order, whatever order they come in, with the idle row's limit", () => {
    const rows = [
      row('idle', { withLibrary: [12.34], withoutLibrary: [3.1] }, 10),
      row('load', { withLibrary: [14.2], withoutLibrary: [11] }),
    ]
    expect(table(rows, ['load', 'idle'])).toBe(
      [
        '| Scenario | With (ms) | Without (ms) | Difference (ms) | Limit (ms) | Runs |',
        '| :------- | --------: | -----------: | --------------: | ---------: | ---: |',
        '| Load     |      14.2 |         11.0 |             3.2 |            |    1 |',
        '| Idle     |      12.3 |          3.1 |             9.2 |         10 |    1 |',
      ].join('\n'),
    )
  })

  it('marks a limit that the difference exceeds', () => {
    const idle = row('idle', { withLibrary: [25], withoutLibrary: [3] }, 10)
    expect(table([idle]).split('\n')[2]).toBe(
      '| Idle     |      25.0 |          3.0 |            22.0 | 10, exceeded |    1 |',
    )
  })
})

describe('unmeasured', () => {
  it('names the scenarios that have no row, in order', () => {
    const rows = [row('idle', { withLibrary: [5], withoutLibrary: [4] })]
    expect(unmeasured(rows, ['load', 'idle', 'carousel'])).toEqual(['load', 'carousel'])
  })
})
