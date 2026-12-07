import { describe, expect, it } from 'bun:test'
import { readWorkflow } from './workflow.js'

/**
 * What CodeQL scans (#51). `legacy/2018/` is outside the threat model,
 * neither built nor shipped, so it is left out. The tests run in CI, which
 * the threat model covers, so they are scanned.
 */

/** CodeQL's configuration, as far as the tests go. */
interface Config {
  readonly paths?: readonly string[]
  readonly 'paths-ignore'?: readonly string[]
}

const init = (readWorkflow('ci.yml').jobs?.codeql?.steps ?? []).find((step) =>
  (step.uses ?? '').startsWith('github/codeql-action/init@'),
)

/** The configuration that the init step passes, inline. */
const config = Bun.YAML.parse(String(init?.with?.config ?? '')) as Config | null

/**
 * Whether a path pattern leaves out a directory.
 *
 * @param pattern - A pattern from `paths-ignore`.
 * @param directory - The directory, without a slash.
 * @returns True when the pattern is the directory or reaches into it.
 */
const covers = (pattern: string, directory: string): boolean =>
  pattern === '**' ||
  pattern.replace(/\/(\*\*)?$/, '') === directory ||
  pattern.startsWith(`${directory}/`)

describe('CodeQL in ci.yml', () => {
  it('leaves out legacy/', () => {
    expect(config?.['paths-ignore']?.some((pattern) => covers(pattern, 'legacy'))).toBe(true)
  })

  it('still scans the packages and the tests', () => {
    for (const directory of ['packages', 'tests']) {
      expect(config?.['paths-ignore']?.some((pattern) => covers(pattern, directory))).toBe(false)
    }
    expect(config?.paths).toBeUndefined()
  })
})
