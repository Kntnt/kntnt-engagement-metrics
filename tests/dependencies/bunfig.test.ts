import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * How Bun resolves a dependency when someone adds or updates one (#51). A
 * version that was published moments ago, as a hijacked one often is, is
 * held back until it has been out long enough to be caught.
 */

/** bunfig.toml, as Bun reads it. */
const bunfig = Bun.TOML.parse(readFileSync(join(import.meta.dir, '../../bunfig.toml'), 'utf8')) as {
  readonly install?: Readonly<Record<string, unknown>>
}

describe('bunfig.toml', () => {
  it('installs no version published less than 7 days ago', () => {
    // Bun counts minimumReleaseAge in seconds.
    expect(bunfig.install?.minimumReleaseAge).toBe(7 * 24 * 60 * 60)
  })

  it('exempts no package from it', () => {
    expect(bunfig.install?.minimumReleaseAgeExcludes).toBeUndefined()
  })

  it('still pins what bun add adds to an exact version', () => {
    expect(bunfig.install?.exact).toBe(true)
  })
})
