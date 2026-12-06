/**
 * Prints one table of the medians of several runs of the CPU budget, such as
 * three runs on CI, by which #41 judges its targets: per scenario, the median
 * of the runs' differences, each run's difference, and the median of each
 * count. One run's difference varies by several milliseconds between two
 * runs of the same core.
 *
 * Usage: bun tests/budget/cpu-median.ts <run>...
 *
 * Each <run> is one run of the budget: the rows file that CPU_RESULTS named,
 * or a directory that holds the rows files of the run's machines, at any
 * depth, as `gh run download <run-id> --pattern 'cpu-results-*' --dir <run>`
 * leaves them.
 *
 * Exits with 1 when a scenario has no row in some run, and names it, because
 * its median then is of fewer runs.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { medianCaption, medians, medianTable, type Row, unmeasured } from './table.js'

/** The rows files of one run: the file given, or the JSON files in the directory given. */
const files = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path, { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(path, name))
    : [path]

const paths = process.argv.slice(2)
if (!paths.length) {
  console.error('Usage: bun tests/budget/cpu-median.ts <run>...')
  process.exit(2)
}

const runs = paths.map((path) =>
  files(path).flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as Row[]),
)
const rows = medians(runs)
const missing = unmeasured(rows)
const fewer = rows.filter((row) => row.differences.length < runs.length)
console.log(
  [
    medianCaption(runs.length),
    '',
    medianTable(rows),
    ...(missing.length ? ['', `Not measured: ${missing.join(', ')}.`] : []),
    ...(fewer.length
      ? [
          '',
          `Measured in fewer runs: ${fewer.map((row) => `${row.scenario} (${row.differences.length})`).join(', ')}.`,
        ]
      : []),
  ].join('\n'),
)
if (missing.length || fewer.length) process.exit(1)
