import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * No cache may reach a job that can publish or change the repository (#51).
 * CI's jobs, which run every dev dependency, can write to the Actions cache,
 * so whatever such a job restores may have been planted by one of them.
 */

/** A step, as far as caches go. */
interface Step {
  readonly uses?: string
  readonly with?: Readonly<Record<string, unknown>>
}

/** A job, as far as caches go. */
interface Job {
  readonly permissions?: unknown
  readonly steps?: readonly Step[]
}

/** A workflow, as far as caches go. */
interface Workflow {
  readonly permissions?: unknown
  readonly jobs?: Readonly<Record<string, Job>>
}

/** The directory of the repository's workflows. */
const workflowsDir = join(import.meta.dir, '../../.github/workflows')

/**
 * Whether a job's token can publish or change the repository: `id-token:
 * write` for npm's trusted publishing, or `contents: write` for the release's
 * files.
 *
 * @param permissions - The job's own permissions, else the workflow's.
 * @returns True also when neither sets any, because the repository's
 *   default token may then be allowed to write.
 */
const holdsWriteToken = (permissions: unknown): boolean => {
  if (permissions === undefined) return true
  if (permissions === 'write-all') return true
  if (typeof permissions !== 'object' || permissions === null) return false
  const scopes = permissions as Record<string, unknown>
  return scopes['id-token'] === 'write' || scopes.contents === 'write'
}

/**
 * Whether an input is on, as GitHub passes it to an action: a YAML boolean
 * or the same word as a string.
 *
 * @param value - The input's value.
 * @param on - The value that turns it on.
 * @returns True when the input is set to `on`.
 */
const isSet = (value: unknown, on: boolean): boolean => value === on || value === String(on)

/**
 * Why a step can restore a cache.
 *
 * @param step - The step.
 * @returns The reason, or null when it cannot.
 */
const restores = (step: Step): string | null => {
  const action = step.uses ?? ''
  const inputs = step.with ?? {}
  // setup-bun restores the Bun binary from the cache unless told not to.
  if (action.startsWith('oven-sh/setup-bun@') && !isSet(inputs['no-cache'], true)) {
    return 'setup-bun without no-cache: true'
  }
  // setup-node caches the package manager's store when it finds one, and
  // whenever `cache` names one.
  if (
    action.startsWith('actions/setup-node@') &&
    (!isSet(inputs['package-manager-cache'], false) || Boolean(inputs.cache))
  ) {
    return 'setup-node with its package-manager cache on'
  }
  if (action.startsWith('actions/cache@') || action.startsWith('actions/cache/')) {
    return 'actions/cache'
  }
  return null
}

/**
 * The steps that can restore a cache in a job that holds a write token.
 *
 * @param workflow - A parsed workflow.
 * @returns One line per such step: the job and the reason.
 */
const cachesInWriteJobs = (workflow: Workflow): string[] =>
  Object.entries(workflow.jobs ?? {}).flatMap(([name, job]) => {
    if (!holdsWriteToken(job.permissions ?? workflow.permissions)) return []
    return (job.steps ?? []).flatMap((step) => {
      const reason = restores(step)
      return reason === null ? [] : [`${name}: ${reason}`]
    })
  })

/**
 * Parses a workflow written as YAML.
 *
 * @param yaml - The workflow's text.
 * @returns The workflow.
 */
const parse = (yaml: string): Workflow => Bun.YAML.parse(yaml) as Workflow

describe('the repository’s workflows', () => {
  it('give no cache to a job that holds id-token: write or contents: write', () => {
    const files = readdirSync(workflowsDir).filter((file) => /\.ya?ml$/.test(file))
    expect(files).toContain('release.yml')
    const found = files.flatMap((file) =>
      cachesInWriteJobs(parse(readFileSync(join(workflowsDir, file), 'utf8'))).map(
        (line) => `${file} ${line}`,
      ),
    )
    expect(found).toEqual([])
  })
})

describe('a job that holds a write token', () => {
  /**
   * A workflow of one job with an id-token and one step.
   *
   * @param step - The step, as YAML.
   * @returns The workflow, parsed.
   */
  const publishing = (step: string): Workflow =>
    parse(`
permissions:
  contents: read
jobs:
  publish:
    permissions:
      id-token: write
    steps:
${step}
`)

  it('may not restore Bun from the cache', () => {
    const bun = '      - uses: oven-sh/setup-bun@0c5077e # v2'
    expect(cachesInWriteJobs(publishing(bun))).toEqual([
      'publish: setup-bun without no-cache: true',
    ])
    expect(
      cachesInWriteJobs(publishing(`${bun}\n        with:\n          no-cache: true`)),
    ).toEqual([])
  })

  it('may not restore the package manager’s store with setup-node', () => {
    const node = '      - uses: actions/setup-node@8fccf15 # v7'
    const off = `${node}\n        with:\n          package-manager-cache: false`
    expect(cachesInWriteJobs(publishing(node))).toEqual([
      'publish: setup-node with its package-manager cache on',
    ])
    expect(cachesInWriteJobs(publishing(`${off}\n          cache: npm`))).toEqual([
      'publish: setup-node with its package-manager cache on',
    ])
    expect(cachesInWriteJobs(publishing(off))).toEqual([])
  })

  it('may not use actions/cache', () => {
    expect(cachesInWriteJobs(publishing('      - uses: actions/cache@0400d5f # v4'))).toEqual([
      'publish: actions/cache',
    ])
    expect(
      cachesInWriteJobs(publishing('      - uses: actions/cache/restore@0400d5f # v4')),
    ).toEqual(['publish: actions/cache'])
  })

  it('is found by the workflow’s permissions, or by none at all', () => {
    const bun = '      - uses: oven-sh/setup-bun@0c5077e # v2'
    const workflow = (permissions: string): Workflow =>
      parse(`${permissions}\njobs:\n  build:\n    steps:\n${bun}\n`)
    expect(cachesInWriteJobs(workflow('permissions: write-all'))).toHaveLength(1)
    expect(cachesInWriteJobs(workflow('permissions:\n  contents: write'))).toHaveLength(1)
    expect(cachesInWriteJobs(workflow(''))).toHaveLength(1)
    expect(cachesInWriteJobs(workflow('permissions:\n  contents: read'))).toEqual([])
    expect(cachesInWriteJobs(workflow('permissions: read-all'))).toEqual([])
  })
})
