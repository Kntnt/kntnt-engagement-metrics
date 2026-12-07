import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  envOf,
  parseWorkflow,
  readWorkflow,
  type Step,
  shippingJobs,
  type Workflow,
  workflowFiles,
} from './workflow.js'

/**
 * The code the workflows run is named by something that cannot move: an
 * action by its commit's SHA, a container image by its digest, a tool they
 * download by its SHA-256, and Node by its exact version (#51). A tag can
 * be pushed again, so code named by one can change while the workflow does
 * not. A release's assets can be replaced under the same name too, so a job
 * whose output is published or deployed downloads Bun itself, checked by
 * its SHA-256, rather than with setup-bun, which checks no digest.
 */

/** The version of Bun in `.bun-version`, which CI's other jobs install. */
const bunVersion = readFileSync(join(import.meta.dir, '../../.bun-version'), 'utf8').trim()

/**
 * Actions whose metadata, at any SHA, runs a container image that it names
 * by tag. Their SHA pin fixes only the metadata, not the code that runs.
 */
const actionsWithTaggedImages = ['google/osv-scanner-action', 'ossf/scorecard-action']

/** A step, with its job's name and the variables it sees in `env`. */
interface Placed {
  readonly job: string
  readonly step: Step
  readonly env: Readonly<Record<string, unknown>>
}

/**
 * Every step of every job in a workflow, with the job's name and its env.
 *
 * @param workflow - A parsed workflow.
 * @returns The steps.
 */
const stepsOf = (workflow: Workflow): Placed[] =>
  Object.entries(workflow.jobs ?? {}).flatMap(([job, body]) =>
    (body.steps ?? []).map((step) => ({ job, step, env: envOf(workflow, body, step) })),
  )

/**
 * A step's input with each `${{ env.NAME }}` replaced by the variable, as
 * GitHub expands it before the action sees it, so that a version kept in
 * the workflow's env is checked as the action gets it.
 *
 * @param value - The input's value.
 * @param env - The variables the step sees.
 * @returns The value, expanded, as a string.
 */
const expand = (value: unknown, env: Readonly<Record<string, unknown>>): string =>
  String(value).replace(/\$\{\{\s*env\.([\w-]+)\s*\}\}/g, (_, name: string) =>
    String(env[name] ?? ''),
  )

/**
 * The steps in a workflow that run code named by something that can move.
 *
 * @param workflow - A parsed workflow.
 * @returns One line per such step: its job and why.
 */
const unpinned = (workflow: Workflow): string[] =>
  stepsOf(workflow).flatMap(({ job, step, env }) =>
    whyUnpinned(step, env).map((why) => `${job}: ${why}`),
  )

/**
 * Why a step runs code named by something that can move.
 *
 * @param step - The step.
 * @param env - The variables it sees.
 * @returns One reason per thing that can move.
 */
const whyUnpinned = (step: Step, env: Readonly<Record<string, unknown>>): string[] => {
  const uses = step.uses ?? ''
  const run = step.run ?? ''
  const node = expand(step.with?.['node-version'], env)
  const tagged = actionsWithTaggedImages.filter(
    (action) => uses.startsWith(`${action}@`) || uses.startsWith(`${action}/`),
  )
  return [
    ...(uses.startsWith('docker://') && !/@sha256:[0-9a-f]{64}$/.test(uses)
      ? [`${uses} is not named by its digest`]
      : []),
    ...tagged.map((action) => `${action} runs an image named by tag`),
    ...(/\b(curl|wget)\b/.test(run) && !/\bsha256sum (-c|--check)\b/.test(run)
      ? ['downloads without checking a SHA-256']
      : []),
    ...(uses.startsWith('actions/setup-node@') && !/^\d+\.\d+\.\d+$/.test(node)
      ? [`Node ${node} is not an exact version`]
      : []),
  ]
}

/**
 * Why a step in a job whose output is published or deployed does not
 * install Bun as such a job must: from Bun's release, at `BUN_VERSION`,
 * checked against the SHA-256 in `BUN_SHA256`.
 *
 * @param step - The step.
 * @param env - The variables it sees.
 * @param version - The version in `.bun-version`, which `BUN_VERSION` must be,
 *   so that the two cannot drift apart.
 * @returns One reason per rule the step breaks.
 */
const whyBunUnchecked = (
  step: Step,
  env: Readonly<Record<string, unknown>>,
  version: string,
): string[] => {
  if ((step.uses ?? '').startsWith('oven-sh/setup-bun@')) {
    return ['setup-bun downloads Bun without checking its SHA-256']
  }
  const run = step.run ?? ''
  if (!run.includes('bun-linux-x64.zip')) return []
  const downloaded = String(env.BUN_VERSION)
  return [
    ...(downloaded === version ? [] : [`Bun ${downloaded} is not ${version} from .bun-version`]),
    ...(/^[0-9a-f]{64}$/.test(String(env.BUN_SHA256)) ? [] : ['BUN_SHA256 is not a SHA-256']),
    ...(run.includes('/bun-v$BUN_VERSION/bun-linux-x64.zip') &&
    /"\$BUN_SHA256 [^"]*" \| sha256sum --check/.test(run)
      ? []
      : ['does not check bun-linux-x64.zip of BUN_VERSION against BUN_SHA256']),
  ]
}

/**
 * The ways a job whose output is published or deployed installs Bun
 * without checking it.
 *
 * @param workflow - A parsed workflow.
 * @param version - The version in `.bun-version`.
 * @returns One line per way: the job and why.
 */
const uncheckedBun = (workflow: Workflow, version: string): string[] => {
  const shipping = shippingJobs(workflow)
  return stepsOf(workflow)
    .filter(({ job }) => shipping.has(job))
    .flatMap(({ job, step, env }) =>
      whyBunUnchecked(step, env, version).map((why) => `${job}: ${why}`),
    )
}

/**
 * The jobs in a workflow that download Bun's build for Linux.
 *
 * @param workflow - A parsed workflow.
 * @returns Their names.
 */
const downloadingBun = (workflow: Workflow): string[] =>
  stepsOf(workflow)
    .filter(({ step }) => (step.run ?? '').includes('bun-linux-x64.zip'))
    .map(({ job }) => job)

describe('the repository’s workflows', () => {
  it('install Bun in a job whose output ships checked, at the version in .bun-version', () => {
    const found = workflowFiles().flatMap((file) =>
      uncheckedBun(readWorkflow(file), bunVersion).map((line) => `${file} ${line}`),
    )
    expect(found).toEqual([])
    expect(downloadingBun(readWorkflow('release.yml')).sort()).toEqual(['dry-run', 'publish'])
    expect(downloadingBun(readWorkflow('pages.yml'))).toEqual(['build'])
  })

  it('run only code named by something that cannot move', () => {
    const found = workflowFiles().flatMap((file) =>
      unpinned(readWorkflow(file)).map((line) => `${file} ${line}`),
    )
    expect(found).toEqual([])
  })

  it('still scan the lockfile with osv-scanner and score the repository with Scorecard', () => {
    const ci = JSON.stringify(readWorkflow('ci.yml').jobs?.['osv-scanner'])
    expect(ci).toContain('osv-scanner')
    expect(ci).toContain('--format=sarif')
    expect(ci).toContain('.github/scripts/security-findings.sh osv-scanner osv-scanner.sarif')
    const scorecard = JSON.stringify(readWorkflow('scorecard.yml').jobs?.scorecard)
    expect(scorecard).toContain('docker://ghcr.io/ossf/scorecard-action@sha256:')
    expect(scorecard).toContain('"sarif_file":"scorecard.sarif"')
  })
})

describe('a step', () => {
  /**
   * A workflow of one job with one step.
   *
   * @param step - The step, as YAML.
   * @returns What `unpinned()` finds in it.
   */
  const check = (step: string): string[] =>
    unpinned(parseWorkflow(`jobs:\n  a:\n    steps:\n${step}\n`))

  it('may run an image named by its digest, not by its tag', () => {
    expect(check('      - uses: docker://ghcr.io/o/i:v1')).toHaveLength(1)
    expect(check(`      - uses: docker://ghcr.io/o/i@sha256:${'a'.repeat(64)}`)).toEqual([])
  })

  it('may not use an action that runs an image named by tag', () => {
    expect(check(`      - uses: ossf/scorecard-action@${'1'.repeat(40)}`)).toHaveLength(1)
    expect(
      check(`      - uses: google/osv-scanner-action/osv-scanner-action@${'1'.repeat(40)}`),
    ).toHaveLength(1)
  })

  it('may download a tool only if it checks its SHA-256', () => {
    expect(check('      - run: curl -fsSLO https://example.com/tool')).toHaveLength(1)
    expect(
      check(
        '      - run: |\n          curl -fsSLO https://example.com/tool\n          echo "$SUM  tool" | sha256sum --check',
      ),
    ).toEqual([])
  })

  it('may install Node only by its exact version', () => {
    const node = (version: string): string =>
      `      - uses: actions/setup-node@${'1'.repeat(40)}\n        with:\n          node-version: '${version}'`
    expect(check(node('24'))).toHaveLength(1)
    expect(check(node('24.x'))).toHaveLength(1)
    expect(check(node('24.22.3'))).toEqual([])
  })

  it('may take Node’s version from the env, where it must be exact too', () => {
    /**
     * What `unpinned()` finds in a workflow that sets Node's version in its
     * env, and in its job's, and installs Node from it.
     *
     * @param top - The workflow's NODE_VERSION.
     * @param job - The job's NODE_VERSION, or undefined for none.
     * @returns The findings.
     */
    const fromEnv = (top: string, job?: string): string[] =>
      unpinned(
        parseWorkflow(`
env:
  NODE_VERSION: '${top}'
jobs:
  a:
${job === undefined ? '' : `    env:\n      NODE_VERSION: '${job}'\n`}    steps:
      - uses: actions/setup-node@${'1'.repeat(40)}
        with:
          node-version: \${{ env.NODE_VERSION }}
`),
      )
    expect(fromEnv('24')).toHaveLength(1)
    expect(fromEnv('24.22.3')).toEqual([])
    expect(fromEnv('24.22.3', '24')).toHaveLength(1)
    expect(fromEnv('24', '24.22.3')).toEqual([])
  })
})

describe('a job whose output is published or deployed', () => {
  /** A SHA-256 that is well formed. */
  const sha = 'a'.repeat(64)

  /**
   * What `uncheckedBun()` finds in a workflow of one job with an id-token,
   * against `.bun-version` at 1.4.5.
   *
   * @param step - The job's one step, as YAML.
   * @param permissions - The job's permissions, as YAML.
   * @returns The findings.
   */
  const check = (step: string, permissions = 'id-token: write'): string[] =>
    uncheckedBun(
      parseWorkflow(`
permissions:
  contents: read
jobs:
  publish:
    permissions:
      ${permissions}
    steps:
${step}
`),
      '1.4.5',
    )

  /**
   * A step that downloads Bun and checks it.
   *
   * @param version - Its BUN_VERSION.
   * @param digest - Its BUN_SHA256.
   * @returns The step, as YAML.
   */
  const download = (version: string, digest: string): string => `      - name: Install Bun
        env:
          BUN_VERSION: '${version}'
          BUN_SHA256: '${digest}'
        run: |
          curl -fsSL -o "$RUNNER_TEMP/bun.zip" \\
            "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/bun-linux-x64.zip"
          echo "$BUN_SHA256  $RUNNER_TEMP/bun.zip" | sha256sum --check --strict`

  const setupBun = `      - uses: oven-sh/setup-bun@${'1'.repeat(40)}
        with:
          bun-version-file: .bun-version
          no-cache: true`

  it('may not install Bun with setup-bun, which checks no SHA-256', () => {
    expect(check(setupBun)).toEqual([
      'publish: setup-bun downloads Bun without checking its SHA-256',
    ])
    expect(check(setupBun, 'contents: read')).toEqual([])
  })

  it('may download Bun, checked against its SHA-256, at the version in .bun-version', () => {
    expect(check(download('1.4.5', sha))).toEqual([])
    expect(check(download('1.4.4', sha))).toEqual([
      'publish: Bun 1.4.4 is not 1.4.5 from .bun-version',
    ])
    expect(check(download('1.4.5', 'a'.repeat(63)))).toEqual([
      'publish: BUN_SHA256 is not a SHA-256',
    ])
    expect(check(download('1.4.5', 'A'.repeat(64)))).toEqual([
      'publish: BUN_SHA256 is not a SHA-256',
    ])
  })

  it('may not download Bun without checking it against BUN_SHA256', () => {
    const unchecked = download('1.4.5', sha).replace('"$BUN_SHA256', '"$OTHER')
    expect(check(unchecked)).toEqual([
      'publish: does not check bun-linux-x64.zip of BUN_VERSION against BUN_SHA256',
    ])
  })
})
