/**
 * Prints one table of the CPU budget's scenarios from the rows that several
 * runs of cpu.spec.ts wrote with CPU_RESULTS, as CI's budget job gathers
 * them from the machines that measured them. In GitHub Actions it also adds
 * the table to the job's summary.
 *
 * Usage: bun tests/budget/cpu-table.ts <rows.json>...
 *
 * Exits with 1 when a scenario has no row, because a job failed before it
 * measured it.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { caption, type Row, table, unmeasured } from './table.js'

const rows: Row[] = process.argv
  .slice(2)
  .filter((path) => existsSync(path))
  .flatMap((path) => JSON.parse(readFileSync(path, 'utf8')) as Row[])

const missing = unmeasured(rows)
const report = [
  caption,
  '',
  table(rows),
  ...(missing.length ? ['', `Not measured: ${missing.join(', ')}.`] : []),
].join('\n')
console.log(report)

const summary = process.env.GITHUB_STEP_SUMMARY
if (summary) appendFileSync(summary, `${report}\n`)
if (missing.length) process.exit(1)
