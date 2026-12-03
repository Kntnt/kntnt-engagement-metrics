import { element } from './dom.js'

/**
 * The style of the lists of terms and values that check mode's result and
 * the HUD show. Values, also those beside the HUD's sliders, line up on the
 * right in figures of one width, so that they can be compared at a glance.
 */
export const rowsStyle = `
dl {
  display: grid;
  grid-template-columns: auto auto;
  gap: 2px 16px;
  margin: 0 0 8px;
}
dd, output {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
`

/**
 * The rows of a list of terms and values.
 *
 * @param pairs - Each row's term and value, as shown.
 * @returns A `dt` and a `dd` for each row, to put in a `dl`.
 */
export function rows(pairs: readonly (readonly [string, string])[]): HTMLElement[] {
  return pairs.flatMap(([term, value]) => [
    element('dt', { textContent: term }),
    element('dd', { textContent: value }),
  ])
}

/**
 * A share as a whole percentage, for reading at a glance.
 *
 * @param value - A share from 0 to 1.
 * @returns The percentage, such as `42 %`.
 */
export const percent = (value: number): string => `${Math.round(value * 100)} %`
