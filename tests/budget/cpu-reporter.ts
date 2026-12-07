import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { caption, localFactor, onRunner, type Row, rowAnnotation, table } from './table.js'

/**
 * Gathers the row that each scenario in cpu.spec.ts records, and prints them
 * as one table once every scenario has run, also those whose test failed.
 * With CPU_RESULTS set to a path, it also writes the rows there as JSON, so
 * that CI can print one table from the rows of several machines
 * (cpu-table.ts).
 *
 * Playwright loads a reporter from its module's default export, so this is
 * the one kind of module besides a Playwright config that has one.
 */
export default class CpuReporter implements Reporter {
  readonly #rows: Row[] = []

  onTestEnd(_test: TestCase, result: TestResult): void {
    for (const { type, description } of result.annotations) {
      if (type === rowAnnotation && description) this.#rows.push(JSON.parse(description))
    }
  }

  onEnd(): void {
    if (!this.#rows.length) return
    // Said, so that nobody takes this machine's bounds for CI's.
    const local = onRunner(process.env)
      ? ''
      : `Outside CI, the limits and ceilings are ${localFactor} times CI's (docs/testing-strategy.md, Budgets).\n\n`
    console.log(`\n${caption}\n\n${table(this.#rows)}\n\n${local}`)
    const path = process.env.CPU_RESULTS
    if (!path) return
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(this.#rows))
  }
}
