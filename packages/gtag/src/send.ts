import type { MilestoneReport, Report } from '@kntnt/engagement-metrics'

/**
 * A milestone's event name: a short word for the metric, the value, then the
 * unit, so that `^(read|scroll)_(\d+)(s|pct)$` parses every one (ADR-0010).
 * Milestones are separate names, not one event with a parameter, because
 * GA4 shows names without setup but needs parameters registered first.
 */
const milestoneName = ({ metric, value }: MilestoneReport) =>
  metric === 'readingTime'
    ? `read_${value}s`
    : `${metric === 'scrollDepth' ? 'scroll' : 'read'}_${value}pct`

/** A GA4 event: its name and its parameters, before the page decides how to send it. */
export interface GtagEvent {
  readonly name: string
  readonly params: Readonly<Record<string, number>>
}

/**
 * The GA4 event for a report (ADR-0010).
 *
 * @param report - A report as the core emits it.
 * @returns The event's name and parameters.
 */
export function gtagEvent(report: Report): GtagEvent {
  // Whole numbers, rounded down, so that a parameter never claims more than
  // was measured: a read_75pct event never carries a reading_ratio of 74.
  const { metrics } = report
  const params = {
    reading_time: Math.floor(metrics.readingTime),
    reading_ratio: Math.floor(metrics.readingRatio * 100),
    scroll_depth: Math.floor(metrics.scrollDepth * 100),
  }
  if (report.type === 'milestone') return { name: milestoneName(report), params }
  // The summary's name has no number, so it is never taken for a milestone.
  // Its seconds are sent as they are: summed, they give the page view's
  // reading time in whole seconds.
  return { name: 'read_time', params: { read_seconds: report.addedReadingTime, ...params } }
}
