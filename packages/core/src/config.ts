import type { Config } from './types.js'
import { warn } from './warn.js'

/** The settings a measurer uses where none are given (`docs/api-contracts.md`). */
export const defaults: Config = Object.freeze({
  root: null,
  text: 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption',
  exclude: '',
  readingSpeed: 1100,
  readingZone: 0.667,
  scrollSpeed: 50,
  scrollAverage: 200,
  scrollRelease: 500,
  coverageInterval: 3000,
  reportingThreshold: 10,
  readingTimeMilestones: Object.freeze([10, 30, 60, 120, 300]),
  readingRatioMilestones: Object.freeze([25, 50, 75, 90]),
  scrollDepthMilestones: Object.freeze([25, 50, 75, 100]),
  observe: false,
})

const isPositive = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** A milestone list: positive, finite numbers, at most `max` each. */
const isList =
  (max: number) =>
  (value: unknown): boolean =>
    Array.isArray(value) && value.every((n) => isPositive(n) && n <= max)

/** A selector parses if querying an empty fragment with it does not throw. */
const isSelector = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  try {
    document.createDocumentFragment().querySelector(value)
    return true
  } catch {
    return false
  }
}

const checks: { [K in keyof Config]: (value: unknown) => boolean } = {
  root: (value) => value === null || isSelector(value),
  text: isSelector,
  // The empty string is the default and means that nothing is excluded.
  exclude: (value) => value === '' || isSelector(value),
  readingSpeed: isPositive,
  readingZone: (value) => typeof value === 'number' && value >= 0.1 && value <= 1,
  scrollSpeed: isPositive,
  scrollAverage: isPositive,
  scrollRelease: isPositive,
  coverageInterval: isPositive,
  reportingThreshold: isPositive,
  readingTimeMilestones: isList(Number.POSITIVE_INFINITY),
  readingRatioMilestones: isList(100),
  scrollDepthMilestones: isList(100),
  observe: (value) => typeof value === 'boolean',
}

/**
 * Validates the fields given in `input` and merges them over `base`.
 *
 * Nothing throws, because values often come from CMS settings: an invalid
 * field logs one warning and keeps its value in `base`, and a missing or
 * `undefined` field keeps it silently. Milestone lists are sorted and
 * de-duplicated.
 *
 * @param input - The fields to change.
 * @param base - The defaults at creation, the current config in `configure()`.
 * @returns A new, frozen config.
 */
export function resolveConfig(input: Partial<Config> | undefined, base = defaults): Config {
  const config: Record<string, unknown> = { ...base }
  for (const key of Object.keys(checks) as (keyof Config)[]) {
    const value: unknown = input?.[key]
    if (value === undefined) continue
    if (!checks[key](value)) {
      warn(`invalid ${key}; keeping ${JSON.stringify(base[key])}`)
      continue
    }
    config[key] = Array.isArray(value)
      ? Object.freeze([...new Set(value as number[])].sort((a, b) => a - b))
      : value
  }
  return Object.freeze(config) as unknown as Config
}
