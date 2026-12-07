import { describe, expect, it } from 'bun:test'
import {
  type Counts,
  countsOf,
  exceeded,
  loosened,
  median,
  medians,
  medianTable,
  row,
  table,
  unmeasured,
} from './table.js'

/**
 * The counts of a counting run.
 *
 * @param counts - The counts that are not 0.
 * @returns Every count, 0 where none is given.
 */
const counted = (counts: Partial<Counts>): Counts => countsOf((name) => counts[name] ?? 0)

/** Counts for the tests that are about the times. */
const fillerCounts = counted({
  measurements: 3,
  hitTests: 40,
  styleReads: 120,
  layouts: 5,
  styleRecalcs: 8,
})

/** One counting run, for the tests that are about the times. */
const oneCountingRun = [fillerCounts]

/** What the load scenario counts in each test that lists it. */
const loadCounts = counted({
  measurements: 5,
  hitTests: 23,
  styleReads: 130,
  layouts: 1,
  styleRecalcs: 1,
})

describe('median', () => {
  it('is the middle value of an odd number of runs, in any order', () => {
    expect(median([12.5, 3, 7])).toBe(7)
  })

  it('is the mean of the two middle values of an even number of runs', () => {
    expect(median([10, 2, 4, 30])).toBe(7)
  })
})

/**
 * Limits with a time limit of 10 ms, which the tests assert, and ceilings
 * that fillerCounts stay within.
 */
const limitsOf10ms = {
  limit: 10,
  ceilings: counted({
    measurements: 4,
    hitTests: 50,
    styleReads: 150,
    layouts: 6,
    styleRecalcs: 9,
  }),
}

describe('row', () => {
  it("holds the medians of a scenario's runs with and without the library, and their difference", () => {
    const runs = { withLibrary: [12, 30, 9], withoutLibrary: [4, 2, 3], counts: oneCountingRun }
    expect(row('idle', runs, limitsOf10ms)).toMatchObject({
      scenario: 'idle',
      withLibrary: 12,
      withoutLibrary: 3,
      difference: 9,
      limit: 10,
      runs: 3,
    })
  })

  it("holds the scenario's time limit and the ceiling of each count", () => {
    const runs = { withLibrary: [9], withoutLibrary: [4], counts: oneCountingRun }
    const ceilings = counted({ measurements: 6, hitTests: 29, styleReads: 160, layouts: 2 })
    expect(row('load', runs, { limit: 15, ceilings })).toMatchObject({ limit: 15, ceilings })
  })

  it('holds the median of each count over the counting runs', () => {
    const counts = [
      counted({ measurements: 12, hitTests: 40, styleReads: 300, layouts: 14, styleRecalcs: 20 }),
      counted({ measurements: 10, hitTests: 44, styleReads: 250, layouts: 11, styleRecalcs: 31 }),
      counted({ measurements: 19, hitTests: 42, styleReads: 260, layouts: 12, styleRecalcs: 22 }),
    ]
    const carousel = row('carousel', { withLibrary: [80], withoutLibrary: [30], counts })
    expect(carousel.counts).toEqual({
      measurements: 12,
      hitTests: 42,
      styleReads: 260,
      layouts: 12,
      styleRecalcs: 22,
    })
  })

  it('has neither a limit nor ceilings unless the scenario has them', () => {
    const runs = { withLibrary: [5], withoutLibrary: [4], counts: oneCountingRun }
    expect(row('load', runs)).toMatchObject({ limit: null, ceilings: null })
  })
})

describe('loosened', () => {
  it('multiplies the time limit and every ceiling by the factor', () => {
    const ceilings = counted({
      measurements: 1,
      hitTests: 156,
      styleReads: 30,
      layouts: 1,
      styleRecalcs: 71,
    })
    expect(loosened({ limit: 14, ceilings }, 2)).toEqual({
      limit: 28,
      ceilings: counted({
        measurements: 2,
        hitTests: 312,
        styleReads: 60,
        layouts: 2,
        styleRecalcs: 142,
      }),
    })
  })
})

describe('exceeded', () => {
  const ceilings = counted({
    measurements: 1,
    hitTests: 440,
    styleReads: 30,
    layouts: 1,
    styleRecalcs: 1,
  })

  it('names nothing when the difference and every count are at most their limit and ceilings', () => {
    const counts = counted({
      measurements: 1,
      hitTests: 440,
      styleReads: 26,
      layouts: 1,
      styleRecalcs: 1,
    })
    expect(exceeded({ difference: 46, limit: 46, counts, ceilings })).toEqual([])
  })

  it('names the time limit and each ceiling that the row exceeds, with the figure and its bound', () => {
    const counts = counted({ measurements: 120, hitTests: 352, styleReads: 3120 })
    expect(exceeded({ difference: 81.25, limit: 46, counts, ceilings })).toEqual([
      'difference 81.3 ms, limit 46',
      'geometry measurements 120, ceiling 1',
      'computed-style reads 3120, ceiling 30',
    ])
  })

  it('names nothing in a row without limits', () => {
    expect(exceeded({ difference: 81, limit: null, counts: fillerCounts, ceilings: null })).toEqual(
      [],
    )
  })
})

describe('table', () => {
  it("prints the rows in the scenarios' order, whatever order they come in, with each row's limit and each count with its ceiling", () => {
    const idleCounts = counted({ measurements: 1, hitTests: 180, layouts: 2, styleRecalcs: 11 })
    const idleCeilings = counted({ measurements: 2, hitTests: 230, layouts: 2, styleRecalcs: 12 })
    const loadCeilings = counted({
      measurements: 6,
      hitTests: 29,
      styleReads: 160,
      layouts: 2,
      styleRecalcs: 2,
    })
    const rows = [
      row(
        'idle',
        { withLibrary: [12.34], withoutLibrary: [3.1], counts: [idleCounts] },
        { limit: 10, ceilings: idleCeilings },
      ),
      row(
        'load',
        { withLibrary: [14.2], withoutLibrary: [11], counts: [loadCounts] },
        { limit: 15, ceilings: loadCeilings },
      ),
    ]
    expect(table(rows, ['load', 'idle'])).toBe(
      [
        '| Scenario | With (ms) | Without (ms) | Difference (ms) | Limit (ms) | Runs | Measurements | Hit tests | Style reads | Layouts | Style recalcs |',
        '| :------- | --------: | -----------: | --------------: | ---------: | ---: | -----------: | --------: | ----------: | ------: | ------------: |',
        '| Load     |      14.2 |         11.0 |             3.2 |         15 |    1 |        5 / 6 |   23 / 29 |   130 / 160 |   1 / 2 |         1 / 2 |',
        '| Idle     |      12.3 |          3.1 |             9.2 |         10 |    1 |        1 / 2 | 180 / 230 |       0 / 0 |   2 / 2 |       11 / 12 |',
      ].join('\n'),
    )
  })

  it('marks a ceiling that a count exceeds', () => {
    const counts = [counted({ measurements: 120, hitTests: 352, styleReads: 3120 })]
    const ceilings = counted({ measurements: 1, hitTests: 440, styleReads: 30 })
    const fling = row(
      'fast scrolling',
      { withLibrary: [80], withoutLibrary: [40], counts },
      { limit: 46, ceilings },
    )
    expect(table([fling]).split('\n')[2]).toEndWith(
      '| 120 / 1, exceeded | 352 / 440 | 3120 / 30, exceeded |   0 / 0 |         0 / 0 |',
    )
  })

  it('prints only the counts of a row without limits', () => {
    const load = row('load', { withLibrary: [14.2], withoutLibrary: [11], counts: [loadCounts] })
    expect(table([load]).split('\n')[2]).toEndWith(
      '|            |    1 |            5 |        23 |         130 |       1 |             1 |',
    )
  })

  it('prints a count that is the median of an even number of runs with one decimal', () => {
    const counts = [
      counted({ measurements: 4, hitTests: 10 }),
      counted({ measurements: 5, hitTests: 10 }),
    ]
    const load = row('load', { withLibrary: [14], withoutLibrary: [11], counts })
    expect(table([load]).split('\n')[2]).toContain('|          4.5 |        10 |')
  })

  it('marks a limit that the difference exceeds', () => {
    const idle = row(
      'idle',
      { withLibrary: [25], withoutLibrary: [3], counts: oneCountingRun },
      limitsOf10ms,
    )
    expect(table([idle]).split('\n')[2]).toStartWith(
      '| Idle     |      25.0 |          3.0 |            22.0 | 10, exceeded |    1 |',
    )
  })
})

describe('medians', () => {
  /** A row with the difference in milliseconds and the counts given. */
  const measured = (scenario: 'load' | 'idle', difference: number, counts: Counts) =>
    row(
      scenario,
      { withLibrary: [10 + difference], withoutLibrary: [10], counts: [counts] },
      limitsOf10ms,
    )

  it("holds, in the scenarios' order, the median of three runs' differences and of each count, and each run's difference", () => {
    const runs = [
      [
        measured(
          'idle',
          11.75,
          counted({ measurements: 2, hitTests: 180, layouts: 3, styleRecalcs: 12 }),
        ),
        measured('load', 4.5, loadCounts),
      ],
      [
        measured(
          'load',
          9,
          counted({ measurements: 6, hitTests: 23, styleReads: 140, layouts: 1, styleRecalcs: 2 }),
        ),
        measured(
          'idle',
          5.75,
          counted({ measurements: 1, hitTests: 190, layouts: 2, styleRecalcs: 11 }),
        ),
      ],
      [
        measured(
          'idle',
          4.5,
          counted({ measurements: 1, hitTests: 170, styleReads: 10, layouts: 4, styleRecalcs: 15 }),
        ),
        measured(
          'load',
          3,
          counted({ measurements: 5, hitTests: 25, styleReads: 130, layouts: 2, styleRecalcs: 1 }),
        ),
      ],
    ]
    expect(medians(runs)).toEqual([
      {
        scenario: 'load',
        difference: 4.5,
        differences: [4.5, 9, 3],
        limit: 10,
        counts: loadCounts,
        ceilings: limitsOf10ms.ceilings,
      },
      {
        scenario: 'idle',
        difference: 5.75,
        differences: [11.75, 5.75, 4.5],
        limit: 10,
        counts: counted({ measurements: 1, hitTests: 180, layouts: 3, styleRecalcs: 12 }),
        ceilings: limitsOf10ms.ceilings,
      },
    ])
  })

  it('takes the median of the runs that measured a scenario', () => {
    const runs = [[measured('idle', 6, fillerCounts)], [], [measured('idle', 8, fillerCounts)]]
    expect(medians(runs)[0]).toMatchObject({ difference: 7, differences: [6, 8] })
  })
})

describe('medianTable', () => {
  it("prints the median rows in the scenarios' order, with each run's difference, the limit and each count with its ceiling", () => {
    const idle = {
      scenario: 'idle' as const,
      difference: 11.75,
      differences: [11.75, 12.25, 4.5],
      limit: 10,
      counts: counted({ measurements: 1, hitTests: 180, layouts: 3, styleRecalcs: 12 }),
      ceilings: counted({ measurements: 1, hitTests: 230, layouts: 1, styleRecalcs: 12 }),
    }
    const load = {
      scenario: 'load' as const,
      difference: 4.5,
      differences: [4.5, 9, 3],
      limit: null,
      counts: loadCounts,
      ceilings: null,
    }
    expect(medianTable([idle, load], ['load', 'idle'])).toBe(
      [
        '| Scenario | Difference (ms) | Each run (ms)   |   Limit (ms) | Measurements | Hit tests | Style reads |         Layouts | Style recalcs |',
        '| :------- | --------------: | :-------------- | -----------: | -----------: | --------: | ----------: | --------------: | ------------: |',
        '| Load     |             4.5 | 4.5, 9.0, 3.0   |              |            5 |        23 |         130 |               1 |             1 |',
        '| Idle     |            11.8 | 11.8, 12.3, 4.5 | 10, exceeded |        1 / 1 | 180 / 230 |       0 / 0 | 3 / 1, exceeded |       12 / 12 |',
      ].join('\n'),
    )
  })
})

describe('unmeasured', () => {
  it('names the scenarios that have no row, in order', () => {
    const rows = [row('idle', { withLibrary: [5], withoutLibrary: [4], counts: oneCountingRun })]
    expect(unmeasured(rows, ['load', 'idle', 'carousel'])).toEqual(['load', 'carousel'])
  })
})
