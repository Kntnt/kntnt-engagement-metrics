import type { Metrics, MilestoneReport, Report } from '@kntnt/engagement-metrics'

// The Matomo add-on has the same check in its own report.ts. The add-ons
// share no code at run time: each imports only the core's types.

/** The metrics a milestone can be of. */
const metricNames: readonly string[] = [
  'readingTime',
  'readingRatio',
  'scrollDepth',
] satisfies MilestoneReport['metric'][]

/** Whether `value` is an object whose properties can be read. */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * Whether `value` is a number from 0 to `max`, which leaves out NaN, and
 * infinity for a finite `max`.
 */
const isUpTo = (value: unknown, max: number): value is number =>
  typeof value === 'number' && value >= 0 && value <= max

/**
 * Whether `value` is a whole number of at least 1, as a milestone and the
 * seconds a summary adds are. Safe integers only, so that a huge number,
 * which is whole in JavaScript, is not taken for one.
 */
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1

/**
 * The metrics in `value`, if each lies in its range in docs/api-contracts.md:
 * a finite reading time of at least 0 seconds, and shares from 0 to 1. A
 * share outside them would reach GA4 as a percentage outside 0–100, and a
 * huge one as an infinite percentage.
 */
function metricsOf(value: unknown): Metrics | undefined {
  if (!isObject(value)) return undefined
  const { readingTime, readingRatio, scrollDepth } = value
  if (!isUpTo(readingTime, Number.MAX_VALUE)) return undefined
  if (!isUpTo(readingRatio, 1) || !isUpTo(scrollDepth, 1)) return undefined
  return Object.freeze({ readingTime, readingRatio, scrollDepth })
}

/** The report in `detail`, if it has the shape of one (docs/api-contracts.md). */
function reportOf(detail: unknown): Report | undefined {
  if (!isObject(detail)) return undefined
  const { type } = detail
  const metrics = metricsOf(detail.metrics)
  if (!metrics) return undefined
  if (type === 'summary') {
    const { addedReadingTime } = detail
    return isCount(addedReadingTime)
      ? Object.freeze({ type, addedReadingTime, metrics })
      : undefined
  }
  if (type !== 'milestone') return undefined
  const { metric, value } = detail
  if (typeof metric !== 'string' || !metricNames.includes(metric) || !isCount(value)) {
    return undefined
  }
  // A share's milestones are percentages, at most 100, as the core's
  // settings allow them.
  if (metric !== 'readingTime' && value > 100) return undefined
  return Object.freeze({ type, metric: metric as MilestoneReport['metric'], value, metrics })
}

/**
 * The report that one of the core's DOM events carries, or undefined if it
 * carries none. Any script can dispatch these events, with any detail, and
 * the add-on must neither send what the core would never report nor throw
 * into the page on it. So only a detail with the shape that
 * docs/api-contracts.md gives a report of the event's own kind is taken. A
 * fresh copy is returned, with each value read once, so that a getter cannot
 * give the check one value and the analytics tool another.
 *
 * @param event - A `kntnt-engagement-metrics:milestone` or `:summary` event.
 * @returns A frozen report, or undefined.
 */
export function reportIn(event: Event): Report | undefined {
  try {
    const report = reportOf((event as CustomEvent<unknown>).detail)
    return report && event.type === `kntnt-engagement-metrics:${report.type}` ? report : undefined
  } catch {
    // A detail whose properties throw when they are read, as a Proxy's can,
    // carries no report either.
    return undefined
  }
}
