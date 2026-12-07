import { describe, expect, it } from 'bun:test'
import { type Contexts, evaluate, truthy } from './expression.js'
import {
  canPublish,
  canWrite,
  needsOf,
  permissionsOf,
  readWorkflow,
  type Step,
  workflowFiles,
} from './workflow.js'

/**
 * Which of release.yml's jobs a run starts, and with which tokens (#51). A
 * run by hand is a dry run unless told otherwise, and a dry run must hold no
 * token that can publish or change the repository.
 */

const release = readWorkflow('release.yml')
const jobs = release.jobs ?? {}

/** A way to start release.yml. */
interface Run {
  readonly title: string
  readonly contexts: Contexts
}

/**
 * A run started by publishing a GitHub release.
 *
 * @param tag - The release's tag.
 * @returns The run.
 */
const published = (tag: string): Run => ({
  title: `a published release, ${tag}`,
  contexts: { github: { event_name: 'release', ref: `refs/tags/${tag}` }, inputs: {} },
})

/**
 * A run started by hand.
 *
 * @param ref - The ref it runs on.
 * @param dryRun - The dry-run input, or undefined to leave its default.
 * @returns The run.
 */
const byHand = (ref: string, dryRun?: boolean): Run => ({
  title: `a run by hand on ${ref}${dryRun === undefined ? '' : `, dry-run ${dryRun}`}`,
  contexts: {
    github: { event_name: 'workflow_dispatch', ref },
    inputs: { 'dry-run': dryRun ?? defaultDryRun() },
  },
})

/**
 * The dry-run input's default, as the workflow declares it.
 *
 * @returns The default.
 */
const defaultDryRun = (): unknown => {
  const on = release.on as {
    workflow_dispatch?: { inputs?: Record<string, { default?: unknown }> }
  }
  return on.workflow_dispatch?.inputs?.['dry-run']?.default
}

/**
 * Whether a run starts a job, when every job it needs succeeds.
 *
 * @param name - The job's name.
 * @param run - The run.
 * @returns True when the job and every job it needs run.
 */
const starts = (name: string, run: Run): boolean => {
  const job = jobs[name]
  if (job === undefined) throw new Error(`release.yml has no job ${name}`)
  if (!needsOf(job).every((need) => starts(need, run))) return false
  return job.if === undefined || truthy(evaluate(String(job.if), run.contexts))
}

/**
 * The jobs a run starts that can publish or change the repository.
 *
 * @param run - The run.
 * @returns Their names.
 */
const publishingJobs = (run: Run): string[] =>
  Object.entries(jobs)
    .filter(([name, job]) => canPublish(job, release) && starts(name, run))
    .map(([name]) => name)

/** The runs that publish for real, as docs/ci-and-hooks.md describes them. */
const realRuns = [published('v2.1.0'), byHand('refs/tags/v2.1.0', false)]

/** The runs that must not publish. */
const dryRuns = [
  byHand('refs/heads/main'),
  byHand('refs/heads/main', true),
  byHand('refs/tags/v2.1.0'),
  byHand('refs/tags/v2.1.0', true),
  byHand('refs/heads/feat/x'),
]

/** Runs that do nothing at all, because they are neither. */
const refusedRuns = [byHand('refs/heads/main', false), byHand('refs/heads/v2.1.0', false)]

describe('release.yml', () => {
  it('is a dry run by default when run by hand', () => {
    expect(defaultDryRun()).toBe(true)
  })

  for (const run of realRuns) {
    it(`publishes, in the publish job alone, on ${run.title}`, () => {
      expect(publishingJobs(run)).toEqual(['publish'])
      expect(starts('dry-run', run)).toBe(false)
    })
  }

  for (const run of dryRuns) {
    it(`holds no token that can publish on ${run.title}`, () => {
      expect(publishingJobs(run)).toEqual([])
      expect(starts('dry-run', run)).toBe(true)
    })
  }

  for (const run of refusedRuns) {
    it(`neither publishes nor makes a dry run on ${run.title}`, () => {
      expect(publishingJobs(run)).toEqual([])
      expect(starts('dry-run', run)).toBe(false)
    })
  }

  it('makes the dry run with a token that can only read the code', () => {
    expect(jobs['dry-run']?.permissions).toEqual({ contents: 'read' })
  })

  it('makes the dry run with the publish job’s steps, but for its publish', () => {
    const publish = jobs.publish?.steps ?? []
    const dryRun = (jobs['dry-run']?.steps ?? []).filter(
      (step) => !(step.run ?? '').includes('npm publish --dry-run'),
    )
    expect(dryRun.length).toBeGreaterThan(4)
    for (const step of dryRun) {
      expect(step).toEqual(publish.find(({ name }) => name === step.name) as Step)
    }
  })

  it('makes the dry run without publishing anything', () => {
    const scripts = (jobs['dry-run']?.steps ?? []).map((step) => step.run ?? '').join('\n')
    expect(scripts).toContain('npm publish --dry-run')
    expect(scripts.match(/npm publish(?! --dry-run)/g)).toBeNull()
    expect(scripts).not.toContain('gh release')
  })

  it('publishes only from the release environment, which the maintainer can protect', () => {
    const environments = Object.values(jobs)
      .filter((job) => canWrite(permissionsOf(job, release), 'id-token'))
      .map((job) => (typeof job.environment === 'object' ? job.environment.name : job.environment))
    expect(environments).toEqual(['release'])
  })

  describe('in the publish job', () => {
    const steps = jobs.publish?.steps ?? []
    const index = (found: (step: Step) => boolean): number => steps.findIndex(found)
    const publishing = index((step) => /npm publish --provenance/.test(step.run ?? ''))
    const attaching = index((step) => /gh release upload/.test(step.run ?? ''))
    const comparing = index((step) =>
      (step.run ?? '').includes('.github/scripts/compare-with-npm.sh "$VERSION"'),
    )
    const attesting = index((step) =>
      /^actions\/attest-build-provenance@[0-9a-f]{40}$/.test(step.uses?.split(' ')[0] ?? ''),
    )

    it('compares the files with npm’s before it publishes or attaches anything', () => {
      expect(publishing).toBeGreaterThan(-1)
      expect(attaching).toBeGreaterThan(-1)
      expect(comparing).toBeGreaterThan(-1)
      expect(comparing).toBeLessThan(publishing)
      expect(comparing).toBeLessThan(attaching)
    })

    it('attests every file it attaches, with the action pinned to a SHA, before it attaches them', () => {
      expect(attesting).toBeGreaterThan(-1)
      expect(attesting).toBeLessThan(attaching)
      expect(steps[attesting]?.with?.['subject-path']).toBe('release-files/*')
      expect(steps[attaching]?.run).toContain(' release-files/* ')
    })
  })

  it('asks for attestations: write in the publish job alone', () => {
    const asking = workflowFiles().flatMap((file) => {
      const workflow = readWorkflow(file)
      const writes = (permissions: unknown): boolean =>
        permissions === 'write-all' ||
        (typeof permissions === 'object' &&
          permissions !== null &&
          (permissions as Record<string, unknown>).attestations === 'write')
      const top = writes(workflow.permissions) ? [`${file}`] : []
      const inJobs = Object.entries(workflow.jobs ?? {})
        .filter(([, job]) => writes(job.permissions))
        .map(([name]) => `${file} ${name}`)
      return [...top, ...inJobs]
    })
    expect(asking).toEqual(['release.yml publish'])
  })

  it('runs CI before the dry run and before publishing', () => {
    expect(needsOf(jobs['dry-run'] ?? {})).toContain('ci')
    expect(needsOf(jobs.publish ?? {})).toContain('ci')
    expect(jobs.ci?.uses).toBe('./.github/workflows/ci.yml')
  })

  it('checks the release tag in every run but a dry run', () => {
    const check = (jobs.version?.steps ?? []).find((step) => step.id === 'check')
    expect(check?.run).toContain('tag/v$version')
    const dryRun = String(jobs.version?.env?.DRY_RUN ?? check?.env?.DRY_RUN)
    for (const run of [...realRuns, ...dryRuns, ...refusedRuns]) {
      expect(String(evaluate(dryRun, run.contexts))).toBe(String(starts('dry-run', run)))
    }
  })

  it('checks that the tagged commit is on main in every run but a dry run', () => {
    const steps = jobs.version?.steps ?? []
    const checkout = steps.find(({ uses }) => uses?.startsWith('actions/checkout@'))
    // The whole history, so that origin/main is there to check against,
    // without a token left in the checkout.
    expect(checkout?.with?.['fetch-depth']).toBe(0)
    expect(checkout?.with?.['persist-credentials']).toBe(false)
    const onMain = steps.find(({ run }) => run?.includes('.github/scripts/on-main.sh'))
    expect(onMain).toBeDefined()
    expect(steps.indexOf(onMain as Step)).toBeGreaterThan(steps.indexOf(checkout as Step))
    const dryRun = String(jobs.version?.env?.DRY_RUN)
    for (const run of [...realRuns, ...dryRuns, ...refusedRuns]) {
      const env = { DRY_RUN: String(evaluate(dryRun, run.contexts)) }
      const runs = onMain?.if === undefined || truthy(evaluate(onMain.if, { ...run.contexts, env }))
      expect(runs).toBe(!starts('dry-run', run))
    }
  })
})
