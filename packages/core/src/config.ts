import type { Config } from './types.js'
import { warn } from './warn.js'

/** The settings a measurer uses where none are given (`docs/api-contracts.md`). */
export const defaults: Config = Object.freeze({
  root: null,
  text: 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption',
  // A reader looks things up in a table rather than reading every cell, skims
  // a table of contents, and fills in a form (ADR-0016). A site's own exclude
  // replaces this, so it repeats them if it wants them left out.
  exclude: 'table, nav, form',
  readingSpeed: 1100,
  // From the rough check (#31, ADR-0002): with a ruler on the window, the
  // reader marked where he starts and stops reading before he scrolls, at
  // 10 % and 80 % of the window's height on both a desktop and a phone.
  readingZone: Object.freeze([0.1, 0.8] as const),
  // From the rough check (#31, ADR-0002): on a phone a reader flicks a third
  // to half a screen at a time, at several hundred px/s, and 50 px/s from the
  // 2018 code stopped the clock on every flick. Skimming is faster still.
  scrollSpeed: 400,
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

/**
 * A milestone list: positive whole numbers, at most `max` each. A fraction is
 * invalid because ADR-0010's event names have no room for a decimal point,
 * and GA4 rejects one in an event name.
 */
const isList =
  (max: number) =>
  (value: unknown): boolean =>
    Array.isArray(value) && value.every((n) => Number.isInteger(n) && n > 0 && n <= max)

/**
 * A selector parses if querying an empty fragment with it does not throw.
 * The fragment is made with its constructor, which a name in the page
 * cannot shadow, as it can document.createDocumentFragment.
 */
const isSelector = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  try {
    new DocumentFragment().querySelector(value)
    return true
  } catch {
    return false
  }
}

/**
 * A reading zone: its top and bottom as shares of the window's height, in
 * order and at least 0.1 apart, the smallest zone the old single share
 * allowed. The margin lets 0.2 and 0.3 count as 0.1 apart in floating point.
 */
const isZone = (value: unknown): boolean => {
  if (!Array.isArray(value) || value.length !== 2) return false
  const [top, bottom] = value
  return (
    typeof top === 'number' &&
    typeof bottom === 'number' &&
    top >= 0 &&
    bottom <= 1 &&
    bottom - top > 0.1 - 1e-9
  )
}

/**
 * An object's own value for `key`, never one it inherits. A plain object and
 * a script tag's dataset both inherit from Object.prototype, where a script,
 * or a bug in a parser on the page, may have put a setting's name. A browser
 * without Object.hasOwn, which is younger than the APIs the core needs to
 * start, gets no value and raises nothing (ADR-0005): it never measures.
 */
const own = (object: object | null | undefined, key: string): unknown =>
  object != null && Object.hasOwn?.(object, key)
    ? (object as Record<string, unknown>)[key]
    : undefined

const checks: { [K in keyof Config]: (value: unknown) => boolean } = {
  root: (value) => value === null || isSelector(value),
  text: isSelector,
  // The empty string excludes nothing, as a site may want instead of the default.
  exclude: (value) => value === '' || isSelector(value),
  // At least a letter a minute, far slower than anyone reads: the slowest
  // rate in the README's table of reading speeds per script is about 220,
  // for Hindi. The clock credits (elapsed / 60000) × readingSpeed letters at
  // each settle, and the timer can fire a millisecond apart. Below about
  // 1e-303, a millisecond's credit loses its precision or rounds to 0, so
  // the reading time can stop a hair short of a milestone, and the timer
  // then wakes for it every millisecond on a page where nobody does
  // anything. A person who may change a CMS setting but not add scripts can
  // set it (docs/security.md).
  readingSpeed: (value) => isPositive(value) && (value as number) >= 1,
  readingZone: isZone,
  scrollSpeed: isPositive,
  scrollAverage: isPositive,
  scrollRelease: isPositive,
  // At least a second. The check runs this often on a page where nobody
  // does anything, while covered text alone stops the clock, and a value
  // near 0 would make it run many times a second. A person who may change
  // a CMS setting but not add scripts can set it (docs/security.md).
  // Nothing on a page needs it sooner: it only notices a pop-up opening or
  // closing over the text, and a second late costs at most a second of
  // credit.
  coverageInterval: (value) => isPositive(value) && (value as number) >= 1000,
  reportingThreshold: isPositive,
  readingTimeMilestones: isList(Infinity),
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
 * de-duplicated; a reading zone already is, since its top must lie above
 * its bottom.
 *
 * @param input - The fields to change.
 * @param base - The defaults at creation, the current config in `configure()`.
 * @returns A new, frozen config.
 */
export function resolveConfig(input: Partial<Config> | undefined, base = defaults): Config {
  const config: Record<string, unknown> = { ...base }
  for (const key of Object.keys(checks) as (keyof Config)[]) {
    let value = own(input, key)
    if (value === undefined) continue
    // A list is copied before it is validated, and the copy is kept. Only
    // its own items are copied, so the copy has undefined for a hole, as in
    // [10, , 30], which fails the check. every() would skip the hole, and a
    // milestone would be undefined. A spread would read the hole's index
    // from a prototype, where a script or a prototype pollution bug could
    // have put an item. Each item is read once, so a getter cannot give one
    // value to the check and another to the list kept.
    if (Array.isArray(value)) {
      const list = value
      value = Array.from({ length: list.length }, (_, index) => own(list, `${index}`))
    }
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

/**
 * Turns the `data-` attributes of a script tag into settings (ADR-0012).
 * `dataset` names them as the config does, so `data-reading-speed` is
 * `readingSpeed`. Nothing is validated here: `resolveConfig()` warns about
 * any value that does not parse, as it does for the JavaScript API.
 * Attributes that are not settings are ignored, because other tools, such
 * as consent managers and CDNs, add their own to script tags.
 *
 * @param dataset - The script tag's `dataset`.
 * @returns The settings, and whether `data-start="manual"` is set.
 */
export function parseDataset(dataset: DOMStringMap): { config: Partial<Config>; manual: boolean } {
  const config: Record<string, unknown> = {}
  for (const key of Object.keys(defaults) as (keyof Config)[]) {
    const value = own(dataset, key)
    if (value !== undefined) config[key] = parseValue(defaults[key], value)
  }
  return { config, manual: own(dataset, 'start') === 'manual' }
}

/**
 * An attribute's value, in the type of the setting's default. A value that is
 * not a string, which no attribute gives, is left for resolveConfig() to
 * validate, rather than split, which would throw.
 */
function parseValue(base: Config[keyof Config], value: unknown): unknown {
  if (typeof value !== 'string') return value
  if (typeof base === 'number') return Number(value)
  // Milestones and the reading zone are numbers separated by spaces. An
  // empty list is no milestones, and no reading zone.
  if (Array.isArray(base)) return value.split(/\s+/).filter(Boolean).map(Number)
  if (typeof base !== 'boolean') return value
  // A boolean is true when present and empty, as in HTML, or `true`. Any
  // other value stays a string, which resolveConfig() rejects with a warning.
  return value === '' || value === 'true' || (value === 'false' ? false : value)
}
