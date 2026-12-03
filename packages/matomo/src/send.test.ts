import { describe, expect, it } from 'bun:test'
import type { MilestoneReport, SummaryReport } from '@kntnt/engagement-metrics'
import { command } from './send.js'

// The Matomo events of docs/api-contracts.md, *Matomo add-on*, and ADR-0010.

const metrics = { readingTime: 42.7, readingRatio: 0.51, scrollDepth: 0.8 }

const milestone = (metric: MilestoneReport['metric'], value: number): MilestoneReport => ({
  type: 'milestone',
  metric,
  value,
  metrics,
})

const summary = (addedReadingTime: number): SummaryReport => ({
  type: 'summary',
  addedReadingTime,
  metrics,
})

describe('command', () => {
  it('sends a reading time milestone as "read ns", without a value', () => {
    expect(command(milestone('readingTime', 30), 'An article')).toStrictEqual([
      'trackEvent',
      'Reading',
      'read 30s',
      'An article',
    ])
  })

  it('sends a reading ratio milestone as "read n%"', () => {
    expect(command(milestone('readingRatio', 50), 'An article')).toStrictEqual([
      'trackEvent',
      'Reading',
      'read 50%',
      'An article',
    ])
  })

  it('sends a scroll depth milestone as "scroll n%"', () => {
    expect(command(milestone('scrollDepth', 75), 'An article')).toStrictEqual([
      'trackEvent',
      'Reading',
      'scroll 75%',
      'An article',
    ])
  })

  it('sends a summary as "read time", with the added seconds as the value', () => {
    expect(command(summary(17), 'An article')).toStrictEqual([
      'trackEvent',
      'Reading',
      'read time',
      'An article',
      17,
    ])
  })

  it("names the event after the page's title as given", () => {
    expect(command(milestone('readingTime', 10), '')[3]).toBe('')
    expect(command(summary(1), 'Räksmörgås – "quoted"')[3]).toBe('Räksmörgås – "quoted"')
  })
})

describe("ADR-0010's regular expression", () => {
  const pattern = /^(read|scroll) (\d+)(s|%)$/

  it('parses every milestone back into its metric word, value and unit', () => {
    // The defaults of docs/api-contracts.md, then other whole numbers.
    const cases = [
      { metric: 'readingTime', values: [10, 30, 60, 120, 300, 1, 3600], word: 'read', unit: 's' },
      { metric: 'readingRatio', values: [25, 50, 75, 90, 1, 100], word: 'read', unit: '%' },
      { metric: 'scrollDepth', values: [25, 50, 75, 100, 1, 10], word: 'scroll', unit: '%' },
    ] as const
    for (const { metric, values, word, unit } of cases) {
      for (const value of values) {
        const action = command(milestone(metric, value), 'Title')[2]
        expect(pattern.exec(action)?.slice(1)).toEqual([word, String(value), unit])
      }
    }
  })

  it('does not match the summary, which has no number in its name', () => {
    expect(pattern.test(command(summary(5), 'Title')[2])).toBe(false)
  })
})
