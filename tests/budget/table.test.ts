import { describe, expect, it } from 'bun:test'
import { type Counts, median, medians, medianTable, row, table, unmeasured } from './table.js'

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

describe('medians', () => {
  /** A row with the difference in milliseconds and the counts given. */
  const measured = (scenario: 'load' | 'idle', difference: number, counts: Counts) =>
    row(scenario, { withLibrary: [10 + difference], withoutLibrary: [10], counts: [counts] }, 10)

  it("holds, in the scenarios' order, the median of three runs' differences and of each count, and each run's difference", () => {
    const runs = [
      [
        measured('idle', 11.75, counted(2, 180, 0, 3, 12)),
        measured('load', 4.5, counted(5, 23, 130, 1, 1)),
      ],
      [
        measured('load', 9, counted(6, 23, 140, 1, 2)),
        measured('idle', 5.75, counted(1, 190, 0, 2, 11)),
      ],
      [
        measured('idle', 4.5, counted(1, 170, 10, 4, 15)),
        measured('load', 3, counted(5, 25, 130, 2, 1)),
      ],
    ]
    expect(medians(runs)).toEqual([
      {
        scenario: 'load',
        difference: 4.5,
        differences: [4.5, 9, 3],
        limit: 10,
        counts: counted(5, 23, 130, 1, 1),
      },
      {
        scenario: 'idle',
        difference: 5.75,
        differences: [11.75, 5.75, 4.5],
        limit: 10,
        counts: counted(1, 180, 0, 3, 12),
      },
    ])
  })

  it('takes the median of the runs that measured a scenario', () => {
    const runs = [[measured('idle', 6, someCounts)], [], [measured('idle', 8, someCounts)]]
    expect(medians(runs)[0]).toMatchObject({ difference: 7, differences: [6, 8] })
  })
})

describe('medianTable', () => {
  it("prints the median rows in the scenarios' order, with each run's difference, the limit and each count", () => {
    const idle = {
      scenario: 'idle' as const,
      difference: 11.75,
      differences: [11.75, 12.25, 4.5],
      limit: 10,
      counts: counted(1, 180, 0, 3, 12),
    }
    const load = {
      scenario: 'load' as const,
      difference: 4.5,
      differences: [4.5, 9, 3],
      limit: null,
      counts: counted(5, 23, 130, 1, 1),
    }
    expect(medianTable([idle, load], ['load', 'idle'])).toBe(
      [
        '| Scenario | Difference (ms) | Each run (ms)   |   Limit (ms) | Measurements | Hit tests | Style reads | Layouts | Style recalcs |',
        '| :------- | --------------: | :-------------- | -----------: | -----------: | --------: | ----------: | ------: | ------------: |',
        '| Load     |             4.5 | 4.5, 9.0, 3.0   |              |            5 |        23 |         130 |       1 |             1 |',
        '| Idle     |            11.8 | 11.8, 12.3, 4.5 | 10, exceeded |            1 |       180 |           0 |       3 |            12 |',
      ].join('\n'),
    )
  })
})

describe('unmeasured', () => {
  it('names the scenarios that have no row, in order', () => {
    const rows = [row('idle', { withLibrary: [5], withoutLibrary: [4], counts: anyCounts })]
    expect(unmeasured(rows, ['load', 'idle', 'carousel'])).toEqual(['load', 'carousel'])
  })
})
