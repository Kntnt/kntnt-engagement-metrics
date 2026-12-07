import { describe, expect, it } from 'bun:test'
import { verdict } from './print.js'
import { type Counts, countsOf, type Name, scenarios } from './table.js'

/** No work at all, for the scenarios whose counts the tests are not about. */
const none: Counts = countsOf(() => 0)

/** A row of each scenario within its limit and ceilings. */
const within = scenarios.map((scenario: Name) => ({
  scenario,
  difference: 1,
  counts: none,
  limits: { limit: 2, ceilings: none },
}))

describe('verdict', () => {
  it('is the caption and the table, and passes, when every scenario is measured and within its limits', () => {
    expect(verdict({ caption: 'Caption', table: '| table |', rows: within })).toEqual({
      text: 'Caption\n\n| table |',
      fails: false,
    })
  })

  it('names below the table what each scenario exceeds, and fails', () => {
    const rows = within.map((row) =>
      row.scenario === 'reading'
        ? { ...row, difference: 30.04, counts: countsOf((name) => (name === 'hitTests' ? 300 : 0)) }
        : row,
    )
    expect(verdict({ caption: 'Caption', table: '| table |', rows })).toEqual({
      text:
        'Caption\n\n| table |\n\n' +
        'Exceeded in reading: difference 30.0 ms, limit 2; hit tests 300, ceiling 0.',
      fails: true,
    })
  })

  it('names the scenarios that have no row, and fails', () => {
    const rows = within.filter((row) => row.scenario !== 'carousel')
    expect(verdict({ caption: 'Caption', table: '| table |', rows })).toEqual({
      text: 'Caption\n\n| table |\n\nNot measured: carousel.',
      fails: true,
    })
  })
})
