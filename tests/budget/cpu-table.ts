/**
 * Prints one table of the CPU budget's scenarios from the rows that several
 * runs of cpu.spec.ts wrote with CPU_RESULTS, as CI's budget job gathers
 * them from the machines that measured them. In GitHub Actions it also adds
 * the table to the job's summary.
 *
 * Usage: bun tests/budget/cpu-table.ts <rows.json>...
 *
 * Exits with 1 when a scenario has no row, because a job failed before it
 * measured it, and when a figure exceeds its limit or ceiling: either fails
 * the CPU budget (ADR-0015).
 */
import { existsSync } from 'node:fs'
import { printTable, readRows } from './print.js'
import { caption, table } from './table.js'

const rows = readRows(process.argv.slice(2).filter((path) => existsSync(path)))
printTable({ caption, table: table(rows), rows })
