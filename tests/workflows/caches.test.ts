import { describe, expect, it } from 'bun:test'
import {
  canWrite,
  type Job,
  needsOf,
  parseWorkflow,
  permissionsOf,
  readWorkflow,
  type Step,
  type Workflow,
  workflowFiles,
} from './workflow.js'

/**
 * No cache may reach a job whose output is published or deployed (#51). CI's
 * jobs, which run every dev dependency, can write to the Actions cache, so
 * whatever such a job restores may have been planted by one of them.
 */

/**
 * The scopes with which a job publishes or deploys: `id-token` for npm's
 * trusted publishing and for Pages, `contents` for the release's files, and
 * `pages` for the Pages site.
 */
const publishingScopes = ['id-token', 'contents', 'pages'] as const

/**
 * Whether a job's token can publish, deploy or change the repository.
 *
 * @param job - The job.
 * @param workflow - The workflow it is in.
 * @returns True when it can write with one of the publishing scopes.
 */
const publishes = (job: Job, workflow: Workflow): boolean =>
  publishingScopes.some((scope) => canWrite(permissionsOf(job, workflow), scope))

/**
 * The jobs whose output is published or deployed: those that publish, and
 * every job they need, directly or through another, because what a needed
 * job hands on, as an output or an artifact, can end up in what is
 * published, as the Pages build's artifact does.
 *
 * @param workflow - A parsed workflow.
 * @returns The jobs' names.
 */
const shippingJobs = (workflow: Workflow): Set<string> => {
  const jobs = workflow.jobs ?? {}
  const found = new Set<string>()
  const add = (name: string): void => {
    if (found.has(name)) return
    found.add(name)
    const job = jobs[name]
    if (job !== undefined) needsOf(job).forEach(add)
  }
  for (const [name, job] of Object.entries(jobs)) {
    if (publishes(job, workflow)) add(name)
  }
  return found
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
 * Why a job can restore a cache: each step that can, and the job itself
 * when it does not set `cache-mode: none`, which GitHub enforces through the
 * job's cache token whatever a step asks for. A job that calls another
 * workflow runs no steps of its own: its jobs are CI's, which are meant to
 * use the cache, and only their success is handed on.
 *
 * @param name - The job's name.
 * @param job - The job.
 * @returns One line per reason.
 */
const cachesIn = (name: string, job: Job): string[] => {
  if (job.uses !== undefined) return []
  const steps = (job.steps ?? []).flatMap((step) => {
    const reason = restores(step)
    return reason === null ? [] : [`${name}: ${reason}`]
  })
  const mode = job['cache-mode'] === 'none' ? [] : [`${name}: cache-mode is not none`]
  return [...mode, ...steps]
}

/**
 * The ways a cache can reach a job whose output is published or deployed.
 *
 * @param workflow - A parsed workflow.
 * @returns One line per way: the job and the reason.
 */
const cachesInShippingJobs = (workflow: Workflow): string[] => {
  const jobs = workflow.jobs ?? {}
  return [...shippingJobs(workflow)].flatMap((name) => {
    const job = jobs[name]
    return job === undefined ? [] : cachesIn(name, job)
  })
}

describe('the repository’s workflows', () => {
  it('give no cache to a job whose output is published or deployed', () => {
    const files = workflowFiles()
    expect(files).toContain('release.yml')
    expect(files).toContain('pages.yml')
    const found = files.flatMap((file) =>
      cachesInShippingJobs(readWorkflow(file)).map((line) => `${file} ${line}`),
    )
    expect(found).toEqual([])
  })

  it('count the Pages build, whose artifact is deployed, among such jobs', () => {
    expect([...shippingJobs(readWorkflow('pages.yml'))].sort()).toEqual(['build', 'deploy'])
  })
})

/** A setup-bun step that leaves the cache on, as YAML. */
const bun = '      - uses: oven-sh/setup-bun@0c5077e # v2'

describe('a job that holds a write token', () => {
  /**
   * A workflow of one job with an id-token, no cache mode and one step.
   *
   * @param step - The step, as YAML.
   * @returns The workflow, parsed.
   */
  const publishing = (step: string): Workflow =>
    parseWorkflow(`
permissions:
  contents: read
jobs:
  publish:
    permissions:
      id-token: write
    cache-mode: none
    steps:
${step}
`)

  it('may not restore Bun from the cache', () => {
    expect(cachesInShippingJobs(publishing(bun))).toEqual([
      'publish: setup-bun without no-cache: true',
    ])
    expect(
      cachesInShippingJobs(publishing(`${bun}\n        with:\n          no-cache: true`)),
    ).toEqual([])
  })

  it('may not restore the package manager’s store with setup-node', () => {
    const node = '      - uses: actions/setup-node@8fccf15 # v7'
    const off = `${node}\n        with:\n          package-manager-cache: false`
    expect(cachesInShippingJobs(publishing(node))).toEqual([
      'publish: setup-node with its package-manager cache on',
    ])
    expect(cachesInShippingJobs(publishing(`${off}\n          cache: npm`))).toEqual([
      'publish: setup-node with its package-manager cache on',
    ])
    expect(cachesInShippingJobs(publishing(off))).toEqual([])
  })

  it('may not use actions/cache', () => {
    expect(cachesInShippingJobs(publishing('      - uses: actions/cache@0400d5f # v4'))).toEqual([
      'publish: actions/cache',
    ])
    expect(
      cachesInShippingJobs(publishing('      - uses: actions/cache/restore@0400d5f # v4')),
    ).toEqual(['publish: actions/cache'])
  })

  it('must set cache-mode: none', () => {
    const workflow = parseWorkflow(`
jobs:
  publish:
    permissions:
      contents: write
    steps:
      - run: true
`)
    expect(cachesInShippingJobs(workflow)).toEqual(['publish: cache-mode is not none'])
  })

  it('is found by the workflow’s permissions, or by none at all', () => {
    const workflow = (permissions: string): Workflow =>
      parseWorkflow(`${permissions}\njobs:\n  build:\n    cache-mode: none\n    steps:\n${bun}\n`)
    expect(cachesInShippingJobs(workflow('permissions: write-all'))).toHaveLength(1)
    expect(cachesInShippingJobs(workflow('permissions:\n  contents: write'))).toHaveLength(1)
    expect(cachesInShippingJobs(workflow('permissions:\n  pages: write'))).toHaveLength(1)
    expect(cachesInShippingJobs(workflow(''))).toHaveLength(1)
    expect(cachesInShippingJobs(workflow('permissions:\n  contents: read'))).toEqual([])
    expect(cachesInShippingJobs(workflow('permissions: read-all'))).toEqual([])
  })
})

describe('a job whose output a publishing job uses', () => {
  /**
   * A workflow in which `deploy` holds `pages: write` and needs `build`,
   * which needs `prepare`, as Pages builds an artifact that another job
   * deploys, and in which `check` is needed by nothing.
   *
   * @param prepare - The steps of `prepare`, `build` and `check`, as YAML.
   * @returns The workflow, parsed.
   */
  const pages = (prepare: string): Workflow =>
    parseWorkflow(`
permissions:
  contents: read
jobs:
  check:
    steps:
${prepare}
  prepare:
    cache-mode: none
    steps:
${prepare}
  build:
    needs: prepare
    cache-mode: none
    steps:
${prepare}
  deploy:
    needs: [build]
    cache-mode: none
    permissions:
      pages: write
      id-token: write
    steps:
      - uses: actions/deploy-pages@368f825 # v5
`)

  it('may not restore Bun from the cache, also through another job', () => {
    expect(cachesInShippingJobs(pages(bun)).sort()).toEqual([
      'build: setup-bun without no-cache: true',
      'prepare: setup-bun without no-cache: true',
    ])
    expect(cachesInShippingJobs(pages(`${bun}\n        with:\n          no-cache: true`))).toEqual(
      [],
    )
  })

  it('must set cache-mode: none', () => {
    const workflow = parseWorkflow(`
jobs:
  build:
    permissions:
      contents: read
    steps:
      - run: true
  deploy:
    needs: build
    cache-mode: none
    permissions:
      pages: write
    steps:
      - run: true
`)
    expect(cachesInShippingJobs(workflow)).toEqual(['build: cache-mode is not none'])
  })

  it('may be a called workflow, whose jobs keep their cache', () => {
    const workflow = parseWorkflow(`
permissions:
  contents: read
jobs:
  ci:
    uses: ./.github/workflows/ci.yml
  publish:
    needs: [ci]
    cache-mode: none
    permissions:
      id-token: write
    steps:
      - run: true
`)
    expect(cachesInShippingJobs(workflow)).toEqual([])
  })
})
