/**
 * What cpu-table.ts and cpu-median.ts share: reading the rows that
 * cpu-reporter.ts wrote with CPU_RESULTS, and printing a table of them with
 * its caption, what it lacks and what it exceeds.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { exceeded, type Row, unmeasured } from './table.js'

/**
 * The rows in rows files.
 *
 * @param files - Files that cpu-reporter.ts wrote with CPU_RESULTS.
 * @returns Their rows, in the order of the files.
 */
export const readRows = (files: readonly string[]): Row[] =>
  files.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as Row[])

/** A table to print, with what goes around it. */
export interface Printout {
  /** The line above the table. */
  readonly caption: string
  /** The table. */
  readonly table: string
  /**
   * The table's rows, which tell the scenarios that have none, and the limits
   * and ceilings that their figures exceed.
   */
  readonly rows: readonly Pick<Row, 'scenario' | 'difference' | 'limit' | 'counts' | 'ceilings'>[]
  /** Anything else the table lacks, a line each. */
  readonly gaps?: readonly string[]
}

/** A printout as text, and whether it fails the budget. */
export interface Verdict {
  /** The caption, the table, and below it a line for each thing that fails. */
  readonly text: string
  /** True when the table lacks anything, or a row exceeds a limit or a ceiling. */
  readonly fails: boolean
}

/**
 * A table with its caption, and below it the scenarios that have no row,
 * anything else it lacks, and what each row exceeds. Any of them fails the
 * CPU budget (ADR-0015): a scenario without a row was not measured, because a
 * job failed before it, and a figure is then of fewer runs than it should be.
 *
 * @param printout - The table, its caption, its rows and its other gaps.
 * @returns The text to print, and whether it fails.
 */
export function verdict({ caption, table, rows, gaps = [] }: Printout): Verdict {
  const missing = unmeasured(rows)
  const excesses = rows.flatMap((row) => {
    const what = exceeded(row)
    return what.length ? [`Exceeded in ${row.scenario}: ${what.join('; ')}.`] : []
  })
  const lines = [
    ...(missing.length ? [`Not measured: ${missing.join(', ')}.`] : []),
    ...gaps,
    ...excesses,
  ]
  return {
    text: [caption, '', table, ...lines.flatMap((line) => ['', line])].join('\n'),
    fails: lines.length > 0,
  }
}

/**
 * Prints a table with what goes around it (verdict()). In GitHub Actions it
 * also adds them to the job's summary. Exits with 1 when the verdict fails.
 *
 * @param printout - The table, its caption, its rows and its other gaps.
 */
export function printTable(printout: Printout): void {
  const { text, fails } = verdict(printout)
  console.log(text)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) appendFileSync(summary, `${text}\n`)
  if (fails) process.exit(1)
}
