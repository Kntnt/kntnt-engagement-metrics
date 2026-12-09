import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What the repository's files say about GitHub's security settings (#51).
 * Push protection checks a push whether or not the pre-commit hook ran, but
 * whoever pushes can bypass it, so no file may call it a gate that cannot
 * be skipped. The settings on GitHub that the files rely on, which only the
 * maintainer can change, are listed.
 */

/**
 * Reads a file of the repository.
 *
 * @param path - Its path from the root.
 * @returns Its text.
 */
const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8')

describe('the repository’s files', () => {
  for (const path of [
    'lefthook.yml',
    'CONTRIBUTING.md',
    'docs/ci-and-hooks.md',
    'docs/security.md',
  ]) {
    it(`do not call push protection a gate that cannot be skipped, in ${path}`, () => {
      expect(read(path).replace(/\s+/g, ' ')).not.toMatch(/cannot be skipped/i)
    })
  }

  it('list the security settings on GitHub that they rely on', () => {
    const doc = read('docs/ci-and-hooks.md')
    const section = doc.slice(doc.indexOf('### Security settings (manual setup on GitHub)'))
    expect(section.length).toBeLessThan(doc.length)
    for (const setting of [
      'Private vulnerability reporting',
      'Secret scanning',
      'Push protection',
    ]) {
      expect(section).toContain(`**${setting}`)
    }
  })
})
