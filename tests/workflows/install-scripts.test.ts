import { describe, expect, it } from 'bun:test'
import {
  parseWorkflow,
  readWorkflow,
  shippingJobs,
  type Workflow,
  workflowFiles,
} from './workflow.js'

/**
 * A job whose output is published or deployed installs the dependencies
 * without running their scripts. The root's `prepare` script runs
 * `lefthook install`, and Bun trusts lefthook's own `postinstall`, so an
 * install with scripts would run a tool that only sets up Git hooks in the
 * job that holds the OIDC token. Nothing that job builds needs a script.
 */

/** A command that installs dependencies and, unless told not to, runs their scripts. */
const install = /\b(bun|npm) (install|i|ci)\b/

/**
 * The steps that install dependencies with their scripts, in a job whose
 * output is published or deployed.
 *
 * @param workflow - A parsed workflow.
 * @returns One line per such step: its job and its name.
 */
const installsWithScripts = (workflow: Workflow): string[] => {
  const jobs = workflow.jobs ?? {}
  return [...shippingJobs(workflow)].flatMap((name) =>
    (jobs[name]?.steps ?? [])
      .filter(({ run = '' }) => install.test(run) && !run.includes('--ignore-scripts'))
      .map((step) => `${name}: ${step.name ?? step.run}`),
  )
}

describe('the repository’s workflows', () => {
  it('install no script in a job whose output is published or deployed', () => {
    const found = workflowFiles().flatMap((file) =>
      installsWithScripts(readWorkflow(file)).map((line) => `${file} ${line}`),
    )
    expect(found).toEqual([])
  })
})

describe('a job that holds a write token', () => {
  /**
   * A workflow of one job with an id-token and one step.
   *
   * @param run - The step's script.
   * @returns What `installsWithScripts()` finds in it.
   */
  const check = (run: string): string[] =>
    installsWithScripts(
      parseWorkflow(`
jobs:
  publish:
    permissions:
      id-token: write
    steps:
      - name: Install
        run: ${run}
`),
    )

  it('may install the dependencies only with --ignore-scripts', () => {
    expect(check('bun install --frozen-lockfile')).toEqual(['publish: Install'])
    expect(check('npm ci')).toEqual(['publish: Install'])
    expect(check('bun install --frozen-lockfile --ignore-scripts')).toEqual([])
  })

  it('may run other commands of Bun and npm', () => {
    expect(check('bun run build')).toEqual([])
    expect(check('npm publish --provenance')).toEqual([])
  })
})

describe('a job that ships nothing', () => {
  it('may install with scripts, as CI’s jobs do', () => {
    const workflow = parseWorkflow(`
permissions:
  contents: read
jobs:
  check:
    steps:
      - run: bun install --frozen-lockfile
`)
    expect(installsWithScripts(workflow)).toEqual([])
  })
})
