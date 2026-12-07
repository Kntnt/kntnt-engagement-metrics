import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * How the repository's files tell a reader to check a release's files with
 * their attestations. `gh attestation verify` with `--repo` alone accepts a
 * file that any workflow run of the repository attested, such as the file
 * of the same name from an older release, so every such command also names
 * the workflow that signs the files and the release's tag.
 */

/** The repository's root. */
const root = join(import.meta.dir, '../..')

/**
 * The repository's own Markdown files, outside `legacy/`.
 *
 * @returns Their paths from the root.
 */
const markdownFiles = (): string[] =>
  ['*.md', 'docs/**/*.md', 'packages/*/README.md']
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync(root)])
    .sort()

/**
 * The `gh attestation verify` commands in a text that check a file, as
 * opposed to a mention of the command alone.
 *
 * @param text - The text.
 * @returns Each command, up to the end of its line or code span.
 */
const commandsIn = (text: string): string[] => text.match(/gh attestation verify [^`\n]+/g) ?? []

describe('the repository’s files', () => {
  it('show how to check a release’s files in docs/ci-and-hooks.md', () => {
    expect(commandsIn(readFileSync(join(root, 'docs/ci-and-hooks.md'), 'utf8'))).not.toEqual([])
  })

  it('name the signing workflow and the release’s tag in every check of a file', () => {
    expect(markdownFiles()).toContain('README.md')
    expect(markdownFiles()).toContain('SECURITY.md')
    expect(markdownFiles()).toContain('docs/security.md')
    const loose = markdownFiles().flatMap((path) =>
      commandsIn(readFileSync(join(root, path), 'utf8'))
        .filter(
          (command) =>
            !command.includes(
              '--signer-workflow Kntnt/kntnt-engagement-metrics/.github/workflows/release.yml',
            ) || !/--source-ref refs\/tags\/v\S+/.test(command),
        )
        .map((command) => `${path}: ${command}`),
    )
    expect(loose).toEqual([])
  })
})
