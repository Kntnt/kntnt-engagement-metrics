import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The repository's GitHub Actions workflows, read with Bun's YAML parser, for
 * the tests that hold the build and release chain to its rules (#51).
 */

/** A step of a job, as far as the tests go. */
export interface Step {
  readonly name?: string
  readonly id?: string
  readonly if?: string
  readonly uses?: string
  readonly run?: string
  readonly with?: Readonly<Record<string, unknown>>
  readonly env?: Readonly<Record<string, unknown>>
}

/** A job, as far as the tests go. */
export interface Job {
  readonly name?: string
  readonly if?: string | boolean
  readonly needs?: string | readonly string[]
  readonly permissions?: unknown
  readonly environment?: string | { readonly name?: string }
  readonly 'cache-mode'?: string
  readonly env?: Readonly<Record<string, unknown>>
  /** The workflow a job calls instead of running steps of its own. */
  readonly uses?: string
  readonly steps?: readonly Step[]
}

/** A workflow, as far as the tests go. */
export interface Workflow {
  readonly on?: unknown
  readonly permissions?: unknown
  readonly env?: Readonly<Record<string, unknown>>
  readonly jobs?: Readonly<Record<string, Job>>
}

/** The directory of the repository's workflows. */
export const workflowsDir = join(import.meta.dir, '../../.github/workflows')

/**
 * Parses a workflow written as YAML.
 *
 * @param yaml - The workflow's text.
 * @returns The workflow.
 */
export const parseWorkflow = (yaml: string): Workflow => Bun.YAML.parse(yaml) as Workflow

/**
 * The file names of the repository's workflows.
 *
 * @returns Each `.yml` or `.yaml` file in `.github/workflows/`.
 */
export const workflowFiles = (): string[] =>
  readdirSync(workflowsDir).filter((file) => /\.ya?ml$/.test(file))

/**
 * Reads one of the repository's workflows.
 *
 * @param file - Its file name in `.github/workflows/`.
 * @returns The workflow.
 */
export const readWorkflow = (file: string): Workflow =>
  parseWorkflow(readFileSync(join(workflowsDir, file), 'utf8'))

/**
 * The jobs a job needs, as a list.
 *
 * @param job - The job.
 * @returns The names in its `needs`, which may be one name or a list.
 */
export const needsOf = (job: Job): readonly string[] => {
  if (job.needs === undefined) return []
  return typeof job.needs === 'string' ? [job.needs] : job.needs
}

/**
 * The variables a step sees in its `env` context: the workflow's, then its
 * job's, then its own, each overriding the one before, as GitHub sets them.
 *
 * @param workflow - The workflow.
 * @param job - The step's job.
 * @param step - The step.
 * @returns The variables.
 */
export const envOf = (workflow: Workflow, job: Job, step: Step): Record<string, unknown> => ({
  ...workflow.env,
  ...job.env,
  ...step.env,
})

/**
 * A job's permissions as scopes, or what it gets without its own block.
 *
 * @param job - The job.
 * @param workflow - The workflow it is in.
 * @returns The job's own permissions, else the workflow's, else undefined.
 */
export const permissionsOf = (job: Job, workflow: Workflow): unknown =>
  job.permissions ?? workflow.permissions

/**
 * Whether a job's token holds a scope with write access.
 *
 * @param permissions - The job's permissions, from `permissionsOf()`.
 * @param scope - The scope, such as `id-token` or `contents`.
 * @returns True also when no block sets any, because the repository's
 *   default token may then be allowed to write, and for `write-all`.
 */
export const canWrite = (permissions: unknown, scope: string): boolean => {
  if (permissions === undefined || permissions === 'write-all') return true
  if (typeof permissions !== 'object' || permissions === null) return false
  return (permissions as Record<string, unknown>)[scope] === 'write'
}

/**
 * The scopes with which a job publishes, deploys or changes the repository:
 * `id-token` for npm's trusted publishing, the attestations and Pages,
 * `contents` for the release's files, and `pages` for the Pages site.
 */
const publishingScopes = ['id-token', 'contents', 'pages'] as const

/**
 * Whether a job's token can publish, deploy or change the repository.
 *
 * @param job - The job.
 * @param workflow - The workflow it is in.
 * @returns True when it can write with one of the publishing scopes.
 */
export const canPublish = (job: Job, workflow: Workflow): boolean =>
  publishingScopes.some((scope) => canWrite(permissionsOf(job, workflow), scope))

/**
 * The jobs whose output is published or deployed: those that can publish,
 * and every job they need, directly or through another, because what a
 * needed job hands on, as an output or an artifact, can end up in what is
 * published, as the Pages build's artifact does.
 *
 * @param workflow - A parsed workflow.
 * @returns The jobs' names.
 */
export const shippingJobs = (workflow: Workflow): Set<string> => {
  const jobs = workflow.jobs ?? {}
  const found = new Set<string>()
  const add = (name: string): void => {
    if (found.has(name)) return
    found.add(name)
    const job = jobs[name]
    if (job !== undefined) needsOf(job).forEach(add)
  }
  for (const [name, job] of Object.entries(jobs)) {
    if (canPublish(job, workflow)) add(name)
  }
  return found
}
