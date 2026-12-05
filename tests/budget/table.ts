/**
 * The CPU budget's figures (ADR-0015, docs/testing-strategy.md): the median
 * of each scenario's runs, and the one table that `bun run budget:cpu` and
 * CI print. Pure, so that CI can gather the rows of several machines.
 */

/**
 * The scenarios, in the order the table lists them. Each is also the title
 * of its test in cpu.spec.ts, which `--grep` picks scenarios by.
 */
export const scenarios = [
  'load',
  'idle',
  'reading',
  'fast scrolling',
  'carousel',
  'app shell',
] as const

/** A scenario's name, which is also its test's title. */
export type Name = (typeof scenarios)[number]

/**
 * The type of the annotation in which cpu.spec.ts records each scenario's
 * row, as JSON, for cpu-reporter.ts to gather.
 */
export const rowAnnotation = 'cpu-row'

/** The line printed above the table. */
export const caption =
  'CPU per scenario: median milliseconds of main-thread task time, with the library and without it (ADR-0015).'

/** Milliseconds of main-thread task time in each run of one scenario. */
export interface Runs {
  readonly withLibrary: readonly number[]
  readonly withoutLibrary: readonly number[]
}

/** One scenario's row in the table. */
export interface Row {
  readonly scenario: Name
  /** Median milliseconds with the library. */
  readonly withLibrary: number
  /** Median milliseconds without it. */
  readonly withoutLibrary: number
  /** The first median less the second: what the library costs. */
  readonly difference: number
  /** Milliseconds the difference may reach, or null where #41 has set none yet. */
  readonly limit: number | null
  /** Runs with the library, each matched by one without. */
  readonly runs: number
}

/**
 * Sums up a scenario's runs. The difference is that of the two medians, so
 * that the row's figures add up as printed.
 *
 * @param scenario - The scenario's name.
 * @param runs - Milliseconds of task time in each run, with and without the library.
 * @param limit - Milliseconds the difference may reach, if #41 has set a limit.
 * @returns The scenario's row in the table.
 */
export function row(scenario: Name, runs: Runs, limit: number | null = null): Row {
  const withLibrary = median(runs.withLibrary)
  const withoutLibrary = median(runs.withoutLibrary)
  return {
    scenario,
    withLibrary,
    withoutLibrary,
    difference: withLibrary - withoutLibrary,
    limit,
    runs: runs.withLibrary.length,
  }
}

/**
 * The middle value of the runs, or the mean of the two middle values when
 * the number is even. A median rather than a mean, so that one run slowed
 * by something else on the machine does not move the figure.
 *
 * @param values - Milliseconds of task time in each run, in any order.
 * @returns The median, or NaN when there are no runs.
 */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? Number.NaN
  if (sorted.length % 2) return upper
  return ((sorted[middle - 1] ?? Number.NaN) + upper) / 2
}

/**
 * The scenarios without a row, which a CI job that failed before it
 * measured them leaves out.
 *
 * @param rows - The rows gathered so far.
 * @param order - The scenarios that should have a row, in the table's order.
 * @returns The scenarios in `order` that have none, in that order.
 */
export function unmeasured(rows: readonly Row[], order: readonly Name[] = scenarios): Name[] {
  return order.filter((scenario) => !rows.some((row) => row.scenario === scenario))
}

/** A column of the table. */
interface Column {
  readonly heading: string
  readonly cell: (row: Row) => string
  /** Figures are right-aligned, so that their decimal points line up. */
  readonly figure: boolean
}

const columns: readonly Column[] = [
  {
    heading: 'Scenario',
    cell: (row) => row.scenario.charAt(0).toUpperCase() + row.scenario.slice(1),
    figure: false,
  },
  { heading: 'With (ms)', cell: (row) => row.withLibrary.toFixed(1), figure: true },
  { heading: 'Without (ms)', cell: (row) => row.withoutLibrary.toFixed(1), figure: true },
  { heading: 'Difference (ms)', cell: (row) => row.difference.toFixed(1), figure: true },
  {
    heading: 'Limit (ms)',
    // Marked here, because CI prints the table apart from the failing test.
    cell: (row) =>
      row.limit === null ? '' : `${row.limit}${row.difference > row.limit ? ', exceeded' : ''}`,
    figure: true,
  },
  { heading: 'Runs', cell: (row) => String(row.runs), figure: true },
]

/**
 * The rows as one Markdown table, padded so that it also reads in a log.
 *
 * @param rows - The rows, in any order, as CI gathers them from several machines.
 * @param order - The scenarios' order, which the table follows.
 * @returns The table, a line for the headings, one for the alignment, and one per row.
 */
export function table(rows: readonly Row[], order: readonly Name[] = scenarios): string {
  const rank = (row: Row) => order.indexOf(row.scenario)
  const sorted = [...rows].sort((a, b) => rank(a) - rank(b))
  const cells = sorted.map((row) => columns.map((column) => column.cell(row)))
  const widths = columns.map((column, i) =>
    Math.max(column.heading.length, ...cells.map((line) => line[i]?.length ?? 0)),
  )
  const line = (values: readonly string[]) => `| ${values.join(' | ')} |`
  const pad = (values: readonly string[]) =>
    values.map((value, i) =>
      columns[i]?.figure ? value.padStart(widths[i] ?? 0) : value.padEnd(widths[i] ?? 0),
    )
  const alignment = widths.map((width, i) =>
    columns[i]?.figure ? `${'-'.repeat(width - 1)}:` : `:${'-'.repeat(width - 1)}`,
  )
  return [
    line(pad(columns.map((column) => column.heading))),
    line(alignment),
    ...cells.map((values) => line(pad(values))),
  ].join('\n')
}
