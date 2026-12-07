import { describe, expect, it } from 'bun:test'
import { parseWorkflow, readWorkflow, type Step, type Workflow, workflowFiles } from './workflow.js'

/**
 * The code the workflows run is named by something that cannot move: an
 * action by its commit's SHA, a container image by its digest, a tool they
 * download by its SHA-256, and Node by its exact version (#51). A tag can
 * be pushed again, so code named by one can change while the workflow does
 * not.
 */

/**
 * Actions whose metadata, at any SHA, runs a container image that it names
 * by tag. Their SHA pin fixes only the metadata, not the code that runs.
 */
const actionsWithTaggedImages = ['google/osv-scanner-action', 'ossf/scorecard-action']

/**
 * Every step of every job in a workflow, with the job's name.
 *
 * @param workflow - A parsed workflow.
 * @returns The steps, each with its job's name.
 */
const stepsOf = (workflow: Workflow): { readonly job: string; readonly step: Step }[] =>
  Object.entries(workflow.jobs ?? {}).flatMap(([job, { steps }]) =>
    (steps ?? []).map((step) => ({ job, step })),
  )

/**
 * The steps in a workflow that run code named by something that can move.
 *
 * @param workflow - A parsed workflow.
 * @returns One line per such step: its job and why.
 */
const unpinned = (workflow: Workflow): string[] =>
  stepsOf(workflow).flatMap(({ job, step }) => whyUnpinned(step).map((why) => `${job}: ${why}`))

/**
 * Why a step runs code named by something that can move.
 *
 * @param step - The step.
 * @returns One reason per thing that can move.
 */
const whyUnpinned = (step: Step): string[] => {
  const uses = step.uses ?? ''
  const run = step.run ?? ''
  const node = String(step.with?.['node-version'])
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

describe('the repository’s workflows', () => {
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
})
