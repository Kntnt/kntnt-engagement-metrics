import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Versions in bun.lock that have known vulnerabilities (#51). jsdom brings
 * in undici, and before jsdom 31 also source-map-js, through css-tree, for
 * the tests only. The versions it first locked had advisories fixed within
 * the ranges it asks for, so the lockfile must hold the fixed ones or later,
 * or none at all, as it holds no source-map-js since jsdom 31.
 */

/** The first version of each package that has none of the advisories. */
const fixedIn: Readonly<Record<string, string>> = {
  undici: '7.30.1',
  'source-map-js': '1.2.2',
}

/** bun.lock, as Bun reads it. */
const lock = Bun.JSONC.parse(readFileSync(join(import.meta.dir, '../../bun.lock'), 'utf8')) as {
  readonly packages?: Readonly<Record<string, readonly unknown[]>>
}

/**
 * Every version of a package that bun.lock holds.
 *
 * @param name - The package's name.
 * @returns Its versions, one per place it is installed.
 */
const versionsOf = (name: string): string[] =>
  Object.values(lock.packages ?? {})
    .map((entry) => String(entry[0]))
    .filter((id) => id.startsWith(`${name}@`))
    .map((id) => id.slice(name.length + 1))

describe('bun.lock', () => {
  // So that a misread lockfile, in which no package is found, cannot pass
  // the checks below.
  it('is read: it holds jsdom and undici', () => {
    expect(versionsOf('jsdom').length).toBeGreaterThan(0)
    expect(versionsOf('undici').length).toBeGreaterThan(0)
  })

  for (const [name, fixed] of Object.entries(fixedIn)) {
    it(`holds ${name} ${fixed} or later only, if any`, () => {
      for (const version of versionsOf(name)) {
        expect(Bun.semver.order(version, fixed)).toBeGreaterThanOrEqual(0)
      }
    })
  }
})
