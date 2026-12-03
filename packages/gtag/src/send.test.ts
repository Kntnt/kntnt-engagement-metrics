import { describe, expect, it } from 'bun:test'
import type { Metrics, MilestoneReport, Report } from '@kntnt/engagement-metrics'
import { gtagEvent } from './send.js'

// The GA4 events of ADR-0010, from hand-made reports as the core emits them.

const metrics: Metrics = { readingTime: 31.8, readingRatio: 0.4271, scrollDepth: 0.659 }

const milestone = (metric: MilestoneReport['metric'], value: number): Report => ({
  type: 'milestone',
  metric,
  value,
  metrics,
})

describe('gtagEvent', () => {
  it('names a reading time milestone read_ns, with the metrics in whole numbers', () => {
    expect(gtagEvent(milestone('readingTime', 30))).toEqual({
      name: 'read_30s',
      params: { reading_time: 31, reading_ratio: 42, scroll_depth: 65 },
    })
  })

  it('names a reading ratio milestone read_npct', () => {
    expect(gtagEvent(milestone('readingRatio', 25)).name).toBe('read_25pct')
  })

  it('names a scroll depth milestone scroll_npct', () => {
    expect(gtagEvent(milestone('scrollDepth', 50)).name).toBe('scroll_50pct')
  })

  it('sends a summary as read_time, with the added seconds as read_seconds', () => {
    expect(gtagEvent({ type: 'summary', addedReadingTime: 17, metrics })).toEqual({
      name: 'read_time',
      params: { read_seconds: 17, reading_time: 31, reading_ratio: 42, scroll_depth: 65 },
    })
  })
})

describe("ADR-0010's regular expression", () => {
  const pattern = /^(read|scroll)_(\d+)(s|pct)$/

  // The default milestones (docs/api-contracts.md), and some a site may set:
  // each metric, its milestones, and the word and unit its names parse into.
  const milestones = [
    ['readingTime', [10, 30, 60, 120, 300, 1, 900], 'read', 's'],
    ['readingRatio', [25, 50, 75, 90, 5, 100], 'read', 'pct'],
    ['scrollDepth', [25, 50, 75, 100, 10], 'scroll', 'pct'],
  ] as const

  for (const [metric, values, word, unit] of milestones) {
    for (const value of values) {
      it(`parses the ${metric} milestone ${value} into ${word}, ${value}, ${unit}`, () => {
        const parts = gtagEvent(milestone(metric, value)).name.match(pattern)?.slice(1)
        expect(parts).toEqual([word, String(value), unit])
      })
    }
  }

  it('does not take the summary for a milestone', () => {
    expect(gtagEvent({ type: 'summary', addedReadingTime: 30, metrics }).name).not.toMatch(pattern)
  })
})
