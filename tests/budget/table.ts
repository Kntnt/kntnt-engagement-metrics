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
  'CPU per scenario (ADR-0015): median milliseconds of main-thread task time with the library and without it, ' +
  "and what a run with the library that counts instead of timing saw: the core's geometry measurements, " +
  "hit tests and computed-style reads, and the page's layouts and style recalculations. " +
  'Each count is followed by its ceiling, after a slash.'

/**
 * The line printed above the table of the medians of several runs.
 *
 * @param runs - The number of runs.
 * @returns The line.
 */
export const medianCaption = (runs: number) =>
  `CPU per scenario over ${runs} runs of the budget (ADR-0015): the median of the runs' differences ` +
  "in milliseconds, each run's difference, and the median of each count, followed by its ceiling after a slash."

/**
 * The counts of what the core does over one run's span, counted in a run
 * with the library that is not timed, in the order the tables print them.
 * Unlike time, the counts hardly depend on how busy the machine is. Each has
 * its column's heading, and what the test's log calls it. The other lists of
 * counts derive from this one.
 */
export const countKinds = {
  /** Geometry measurements: the batch of layout reads (docs/algorithm.md, Geometry). */
  measurements: { heading: 'Measurements', words: 'geometry measurements' },
  /** Hit tests: the covered-text check's calls of `document.elementFromPoint`. */
  hitTests: { heading: 'Hit tests', words: 'hit tests' },
  /** Computed-style reads: the core's calls of `getComputedStyle`. */
  styleReads: { heading: 'Style reads', words: 'computed-style reads' },
  /** Layouts of the page, from CDP's `LayoutCount`. */
  layouts: { heading: 'Layouts', words: 'layouts' },
  /** Style recalculations of the page, from CDP's `RecalcStyleCount`. */
  styleRecalcs: { heading: 'Style recalcs', words: 'style recalculations' },
} as const

/** A count's name. */
export type CountName = keyof typeof countKinds

/** The counts' names, in the order the tables print them. */
export const countNames = Object.keys(countKinds) as CountName[]

/** What the core does over one run's span: each count of countKinds, by its name. */
export type Counts = { readonly [name in CountName]: number }

/**
 * Counts with each value from a function of its name, so that a list of
 * counts need not name each one.
 *
 * @param value - Each count's value, from its name.
 * @returns The counts.
 */
export const countsOf = (value: (name: CountName) => number): Counts =>
  Object.fromEntries(countNames.map((name) => [name, value(name)])) as Counts

/** The runs of one scenario. */
export interface Runs {
  /** Milliseconds of main-thread task time in each timed run with the library. */
  readonly withLibrary: readonly number[]
  /** The same without it. */
  readonly withoutLibrary: readonly number[]
  /** What the core did in each counting run. */
  readonly counts: readonly Counts[]
}

/**
 * What a scenario may reach (ADR-0015, docs/testing-strategy.md): a limit on
 * its time, and a ceiling on each count, which catches more work long before
 * the noisy time does.
 */
export interface Limits {
  /** Milliseconds the difference may reach. */
  readonly limit: number
  /** The most each count may reach. */
  readonly ceilings: Counts
}

/**
 * What the limits and ceilings are multiplied by on a machine other than
 * CI's runners, which they were set from. Its timers, frames and processor
 * differ, and with them the times and the counts that timers and frames
 * decide: on the maintainer's Mac, reading made up to 229 hit tests against
 * 126 to 152 on CI, idle took up to 10.8 ms against 5.3, and the carousel's page
 * recalculated style up to 79 times against 62 to 66. Twice the bounds
 * holds an unchanged core there, and still fails a core that does many
 * times the work, as a regression of the kind #46 and #53 removed does.
 */
export const localFactor = 2

/**
 * Whether the budget runs on one of CI's runners, which the limits and
 * ceilings were set from, as GitHub Actions tells.
 *
 * @param env - The process's environment.
 * @returns True on GitHub Actions.
 */
export const onRunner = (env: Readonly<Record<string, string | undefined>>) =>
  env.GITHUB_ACTIONS === 'true'

/**
 * Limits made looser by a factor, for a machine that is not one of CI's
 * runners (localFactor).
 *
 * @param limits - A scenario's limits.
 * @param factor - What the limit and every ceiling are multiplied by.
 * @returns The looser limits.
 */
export const loosened = ({ limit, ceilings }: Limits, factor: number): Limits => ({
  limit: limit * factor,
  ceilings: countsOf((name) => ceilings[name] * factor),
})

/** One scenario's row in the table. */
export interface Row {
  readonly scenario: Name
  /** Median milliseconds with the library. */
  readonly withLibrary: number
  /** Median milliseconds without it. */
  readonly withoutLibrary: number
  /** The first median less the second: what the library costs. */
  readonly difference: number
  /** Milliseconds the difference may reach, or null in a row without limits. */
  readonly limit: number | null
  /** Runs with the library, each matched by one without. */
  readonly runs: number
  /** The median of each count over the counting runs. */
  readonly counts: Counts
  /**
   * The most each count may reach, or null in a row without limits, such as
   * one that a run from before #47 wrote.
   */
  readonly ceilings: Counts | null
}

/**
 * Sums up a scenario's runs. The difference is that of the two medians, so
 * that the row's figures add up as printed.
 *
 * @param scenario - The scenario's name.
 * @param runs - Milliseconds of task time in each run, with and without the library.
 * @param limits - What the scenario may reach, if it has limits.
 * @returns The scenario's row in the table.
 */
export function row(scenario: Name, runs: Runs, limits?: Limits): Row {
  const withLibrary = median(runs.withLibrary)
  const withoutLibrary = median(runs.withoutLibrary)
  return {
    scenario,
    withLibrary,
    withoutLibrary,
    difference: withLibrary - withoutLibrary,
    limit: limits?.limit ?? null,
    runs: runs.withLibrary.length,
    counts: medianCounts(runs.counts),
    ceilings: limits?.ceilings ?? null,
  }
}

/**
 * The median of each count, as of the times.
 *
 * @param counts - The counts of several runs.
 * @returns Each count's median, or NaN when there are no runs.
 */
function medianCounts(counts: readonly Counts[]): Counts {
  return countsOf((name) => median(counts.map((run) => run[name])))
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
 * @param rows - The rows gathered so far, of one run or of several runs' medians.
 * @param order - The scenarios that should have a row, in the table's order.
 * @returns The scenarios in `order` that have none, in that order.
 */
export function unmeasured(
  rows: readonly Pick<Row, 'scenario'>[],
  order: readonly Name[] = scenarios,
): Name[] {
  return order.filter((scenario) => !rows.some((row) => row.scenario === scenario))
}

/** One scenario's row in the table of the medians of several runs of the budget. */
export interface MedianRow {
  readonly scenario: Name
  /** The median of the runs' differences. */
  readonly difference: number
  /** Each run's difference, in the order of the runs. */
  readonly differences: readonly number[]
  /** Milliseconds the difference may reach, or null in a row without limits. */
  readonly limit: number | null
  /** The median of each count over the runs. */
  readonly counts: Counts
  /** The most each count may reach, or null in a row without limits. */
  readonly ceilings: Counts | null
}

/**
 * Sums up several runs of the budget, such as three on CI, per scenario.
 * One run's difference can vary by several milliseconds between two runs of
 * the same core, and #41 judges its targets by this median instead.
 *
 * @param runs - The rows of each run, in any order within a run.
 * @param order - The scenarios, in the order of the rows returned.
 * @returns A row for each scenario that some run measured, with the median
 *   of the differences and of each count over the runs that measured it.
 */
export function medians(
  runs: readonly (readonly Row[])[],
  order: readonly Name[] = scenarios,
): MedianRow[] {
  return order.flatMap((scenario) => {
    const rows = runs.flatMap((run) => run.filter((row) => row.scenario === scenario))
    if (!rows.length) return []
    const differences = rows.map((row) => row.difference)
    return {
      scenario,
      difference: median(differences),
      differences,
      limit: rows[0]?.limit ?? null,
      counts: medianCounts(rows.map((row) => row.counts)),
      // A row from before #47 has no ceilings.
      ceilings: rows[0]?.ceilings ?? null,
    }
  })
}

/** What a row is checked by: its figures, and its limit and ceilings. */
type Checked = Pick<Row, 'difference' | 'limit' | 'counts' | 'ceilings'>

/**
 * Whether a figure is over its bound. A figure may reach its bound.
 *
 * @param value - The figure.
 * @param bound - Its limit or ceiling, or null where there is none.
 * @returns True when there is a bound and the figure is over it.
 */
const over = (value: number, bound: number | null) => bound !== null && value > bound

/**
 * A count as printed: whole, unless it is the median of an even number of
 * runs that differ.
 *
 * @param value - The count, or the median of the counting runs' counts.
 * @returns The count's text.
 */
const countText = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1))

/**
 * What a row exceeds: its time limit and each ceiling that its figures are
 * over, which fails the CPU budget (ADR-0015).
 *
 * @param row - A run's row, or the row of several runs' medians.
 * @returns For each limit or ceiling exceeded, in the table's order, the
 *   figure and its bound in words. None for a row without limits.
 */
export function exceeded(row: Checked): string[] {
  const time = over(row.difference, row.limit)
    ? [`difference ${row.difference.toFixed(1)} ms, limit ${row.limit}`]
    : []
  const counts = countNames.flatMap((name) => {
    const ceiling = row.ceilings?.[name] ?? null
    return over(row.counts[name], ceiling)
      ? [`${countKinds[name].words} ${countText(row.counts[name])}, ceiling ${ceiling}`]
      : []
  })
  return [...time, ...counts]
}

/** What both tables print of a scenario. */
type PrintedRow = Pick<Row, 'scenario'> & Checked

/** A column of a table. */
interface Column<T> {
  readonly heading: string
  readonly cell: (row: T) => string
  /** Figures are right-aligned, so that their decimal points line up. */
  readonly figure: boolean
}

const scenarioColumn: Column<PrintedRow> = {
  heading: 'Scenario',
  cell: (row) => row.scenario.charAt(0).toUpperCase() + row.scenario.slice(1),
  figure: false,
}

const differenceColumn: Column<PrintedRow> = {
  heading: 'Difference (ms)',
  cell: (row) => row.difference.toFixed(1),
  figure: true,
}

/**
 * A bound as a cell prints it, marked when its figure is over it. Marked
 * here, because CI prints the table apart from the failing test.
 *
 * @param value - The figure.
 * @param bound - Its limit or ceiling.
 * @returns The bound, followed by ", exceeded" when the figure is over it.
 */
const boundText = (value: number, bound: number) =>
  `${bound}${over(value, bound) ? ', exceeded' : ''}`

const limitColumn: Column<PrintedRow> = {
  heading: 'Limit (ms)',
  cell: (row) => (row.limit === null ? '' : boundText(row.difference, row.limit)),
  figure: true,
}

/**
 * The columns of the counts, which both tables print after the times: each
 * count, and after a slash its ceiling, where the row has ceilings.
 */
const countColumns: readonly Column<PrintedRow>[] = countNames.map((name) => ({
  heading: countKinds[name].heading,
  cell: (row: PrintedRow) => {
    const count = row.counts[name]
    const ceiling = row.ceilings?.[name]
    return ceiling === undefined
      ? countText(count)
      : `${countText(count)} / ${boundText(count, ceiling)}`
  },
  figure: true,
}))

const columns: readonly Column<Row>[] = [
  scenarioColumn,
  { heading: 'With (ms)', cell: (row) => row.withLibrary.toFixed(1), figure: true },
  { heading: 'Without (ms)', cell: (row) => row.withoutLibrary.toFixed(1), figure: true },
  differenceColumn,
  limitColumn,
  { heading: 'Runs', cell: (row) => String(row.runs), figure: true },
  ...countColumns,
]

const medianColumns: readonly Column<MedianRow>[] = [
  scenarioColumn,
  differenceColumn,
  {
    heading: 'Each run (ms)',
    cell: (row) => row.differences.map((difference) => difference.toFixed(1)).join(', '),
    figure: false,
  },
  limitColumn,
  ...countColumns,
]

/**
 * The rows as one Markdown table, padded so that it also reads in a log.
 *
 * @param rows - The rows, in any order, as CI gathers them from several machines.
 * @param order - The scenarios' order, which the table follows.
 * @returns The table, a line for the headings, one for the alignment, and one per row.
 */
export function table(rows: readonly Row[], order: readonly Name[] = scenarios): string {
  return render(rows, columns, order)
}

/**
 * The rows of several runs' medians as one Markdown table, padded so that
 * it also reads in a log.
 *
 * @param rows - The rows, from medians().
 * @param order - The scenarios' order, which the table follows.
 * @returns The table, a line for the headings, one for the alignment, and one per row.
 */
export function medianTable(
  rows: readonly MedianRow[],
  order: readonly Name[] = scenarios,
): string {
  return render(rows, medianColumns, order)
}

/**
 * Rows as one Markdown table, in the scenarios' order.
 *
 * @param rows - The rows, in any order.
 * @param columns - The table's columns.
 * @param order - The scenarios' order, which the table follows.
 * @returns The table, a line for the headings, one for the alignment, and one per row.
 */
function render<T extends Pick<Row, 'scenario'>>(
  rows: readonly T[],
  columns: readonly Column<T>[],
  order: readonly Name[],
): string {
  const rank = (row: T) => order.indexOf(row.scenario)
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
