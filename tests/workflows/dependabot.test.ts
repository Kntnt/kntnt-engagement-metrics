import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What Dependabot updates, and how soon (#51). It proposes a new version
 * only once it has been out for 7 days, as bunfig.toml lets Bun resolve
 * one, so that a hijacked release is likely to be caught first. Security
 * updates ignore the wait.
 */

/** One entry under `updates`, as far as the tests go. */
interface Update {
  readonly 'package-ecosystem'?: string
  readonly directory?: string
  readonly schedule?: { readonly interval?: string }
  readonly cooldown?: { readonly 'default-days'?: number }
  readonly groups?: Readonly<Record<string, { readonly patterns?: readonly string[] }>>
}

const dependabot = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, '../../.github/dependabot.yml'), 'utf8'),
) as { readonly updates?: readonly Update[] }

const updates = dependabot.updates ?? []

/**
 * The update for an ecosystem.
 *
 * @param ecosystem - The ecosystem, as Dependabot names it.
 * @returns Its update, or undefined.
 */
const updateFor = (ecosystem: string): Update | undefined =>
  updates.find((update) => update['package-ecosystem'] === ecosystem)

describe('dependabot.yml', () => {
  it('waits 7 days after a release before it proposes it, for every ecosystem', () => {
    expect(updates.length).toBeGreaterThan(0)
    for (const update of updates) expect(update.cooldown?.['default-days']).toBe(7)
  })

  for (const ecosystem of ['github-actions', 'bun']) {
    it(`updates ${ecosystem} at the root once a week, in one grouped pull request`, () => {
      const update = updateFor(ecosystem)
      expect(update?.directory).toBe('/')
      expect(update?.schedule?.interval).toBe('weekly')
      expect(Object.values(update?.groups ?? {}).map((group) => group.patterns)).toEqual([['*']])
    })
  }
})
