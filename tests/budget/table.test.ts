import { describe, expect, it } from 'bun:test'
import { type Counts, median, row, table, unmeasured } from './table.js'

/** The counts of a counting run. */
const counted = (
  measurements: number,
  hitTests: number,
  styleReads: number,
  layouts: number,
  styleRecalcs: number,
): Counts => ({ measurements, hitTests, styleReads, layouts, styleRecalcs })

/** Counts for the tests that are about the times. */
const someCounts = counted(3, 40, 120, 5, 8)

/** One counting run, for the tests that are about the times. */
const anyCounts = [someCounts]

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
    const runs = { withLibrary: [12, 30, 9], withoutLibrary: [4, 2, 3], counts: anyCounts }
    expect(row('idle', runs, 10)).toMatchObject({
      scenario: 'idle',
      withLibrary: 12,
      withoutLibrary: 3,
      difference: 9,
      limit: 10,
      runs: 3,
    })
  })

  it('holds the median of each count over the counting runs', () => {
    const counts = [
      counted(12, 40, 300, 14, 20),
      counted(10, 44, 250, 11, 31),
      counted(19, 42, 260, 12, 22),
    ]
    const carousel = row('carousel', { withLibrary: [80], withoutLibrary: [30], counts })
    expect(carousel.counts).toEqual(counted(12, 42, 260, 12, 22))
  })

  it('has no limit unless the scenario has one', () => {
    const runs = { withLibrary: [5], withoutLibrary: [4], counts: anyCounts }
    expect(row('load', runs).limit).toBeNull()
  })
})

describe('table', () => {
  it("prints the rows in the scenarios' order, whatever order they come in, with the idle row's limit and each count", () => {
    const rows = [
      row(
        'idle',
        { withLibrary: [12.34], withoutLibrary: [3.1], counts: [counted(1, 180, 0, 2, 11)] },
        10,
      ),
      row('load', {
        withLibrary: [14.2],
        withoutLibrary: [11],
        counts: [counted(5, 23, 130, 1, 1)],
      }),
    ]
    expect(table(rows, ['load', 'idle'])).toBe(
      [
        '| Scenario | With (ms) | Without (ms) | Difference (ms) | Limit (ms) | Runs | Measurements | Hit tests | Style reads | Layouts | Style recalcs |',
        '| :------- | --------: | -----------: | --------------: | ---------: | ---: | -----------: | --------: | ----------: | ------: | ------------: |',
        '| Load     |      14.2 |         11.0 |             3.2 |            |    1 |            5 |        23 |         130 |       1 |             1 |',
        '| Idle     |      12.3 |          3.1 |             9.2 |         10 |    1 |            1 |       180 |           0 |       2 |            11 |',
      ].join('\n'),
    )
  })

  it('prints a count that is the median of an even number of runs with one decimal', () => {
    const counts = [counted(4, 10, 100, 2, 3), counted(5, 10, 100, 2, 3)]
    const load = row('load', { withLibrary: [14], withoutLibrary: [11], counts })
    expect(table([load]).split('\n')[2]).toContain('|          4.5 |        10 |')
  })

  it('marks a limit that the difference exceeds', () => {
    const idle = row('idle', { withLibrary: [25], withoutLibrary: [3], counts: anyCounts }, 10)
    expect(table([idle]).split('\n')[2]).toStartWith(
      '| Idle     |      25.0 |          3.0 |            22.0 | 10, exceeded |    1 |',
    )
  })
})

describe('unmeasured', () => {
  it('names the scenarios that have no row, in order', () => {
    const rows = [row('idle', { withLibrary: [5], withoutLibrary: [4], counts: anyCounts })]
    expect(unmeasured(rows, ['load', 'idle', 'carousel'])).toEqual(['load', 'carousel'])
  })
})
