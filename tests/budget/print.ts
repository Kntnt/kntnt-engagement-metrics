/**
 * What cpu-table.ts and cpu-median.ts share: reading the rows that
 * cpu-reporter.ts wrote with CPU_RESULTS, and printing a table of them with
 * its caption and what it lacks.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { type Row, unmeasured } from './table.js'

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
  /** The table's rows, which tell the scenarios that have none. */
  readonly rows: readonly Pick<Row, 'scenario'>[]
  /** Anything else the table lacks, a line each. */
  readonly gaps?: readonly string[]
}

/**
 * Prints a table with its caption, and below it the scenarios that have no
 * row and anything else it lacks. In GitHub Actions it also adds them to
 * the job's summary. Exits with 1 when the table lacks anything, because a
 * job failed before it measured a scenario, and a figure is then of fewer
 * runs than it should be.
 *
 * @param printout - The table, its caption, its rows and its other gaps.
 */
export function printTable({ caption, table, rows, gaps = [] }: Printout): void {
  const missing = unmeasured(rows)
  const lacks = [...(missing.length ? [`Not measured: ${missing.join(', ')}.`] : []), ...gaps]
  const report = [caption, '', table, ...lacks.flatMap((line) => ['', line])].join('\n')
  console.log(report)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) appendFileSync(summary, `${report}\n`)
  if (lacks.length) process.exit(1)
}
