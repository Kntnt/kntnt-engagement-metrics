import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blocks } from '../e2e/snippets.js'

/**
 * How the repository's files tell a reader to check a release's files with
 * their attestations. `gh attestation verify` with `--repo` alone accepts a
 * file that any workflow run of the repository attested, such as the file
 * of the same name from an older release, so every such command also names
 * the workflow that signs the files and the release's tag. It finds a
 * file's attestation by its bytes, never by its name, and a release attests
 * all its files in one run, so a genuine file of the release passes under
 * another file's name. Every check therefore also verifies SRI.txt, and
 * finds the file's SHA-384 on SRI.txt's line for the file's name (#52).
 * Each check runs here as a reader runs it, with a fake gh.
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
 * A Markdown file of the repository.
 *
 * @param path - Its path from the root.
 * @returns Its text.
 */
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

/**
 * The `gh attestation verify` commands in a text that check a file, as
 * opposed to a mention of the command alone.
 *
 * @param text - The text.
 * @returns Each command, up to the end of its line or code span.
 */
const commandsIn = (text: string): string[] => text.match(/gh attestation verify [^`\n]+/g) ?? []

/**
 * The checks of a release's file that a Markdown file shows: its fenced
 * code blocks that hold a `gh attestation verify`, each the commands a
 * reader runs, with `<version>` for the release's version and `<file>` for
 * the file's name in the release.
 *
 * @param path - The file's path from the root.
 * @returns Each check's commands.
 */
const checksIn = (path: string): string[] =>
  blocks(path, read(path))
    .map(({ code }) => code)
    .filter((code) => code.includes('gh attestation verify'))

/** The version of the release the checks run on. */
const version = '2.1.0'

/** The script-tag files of a release, which it attests with SRI.txt. */
const scripts = [
  'kntnt-engagement-metrics.min.js',
  'kntnt-engagement-metrics-matomo.min.js',
  'kntnt-engagement-metrics-gtag.min.js',
  'kntnt-engagement-metrics-overlay.min.js',
] as const

/**
 * A fake gh, which verifies a file as `gh attestation verify` does: it
 * finds the attestation by the file's SHA-256, among those in `$ATTESTED`,
 * and checks the repository, the signing workflow and the tag, but never
 * the file's name. A release attests all its files in one run, at one tag,
 * so each of them passes under any name.
 */
const fakeGh = `#!/usr/bin/env bash
[ "$1 $2" = "attestation verify" ] || exit 2
file=$3
shift 3
repo='' signer='' ref=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo) repo=$2; shift ;;
    --signer-workflow) signer=$2; shift ;;
    --source-ref) ref=$2; shift ;;
  esac
  shift
done
digest=$(openssl dgst -sha256 -r "$file" | cut -d ' ' -f 1) || exit 1
if [ "$repo" = Kntnt/kntnt-engagement-metrics ] &&
  [ "$signer" = Kntnt/kntnt-engagement-metrics/.github/workflows/release.yml ] &&
  [ "$ref" = refs/tags/v${version} ] &&
  grep -qxF "$digest" "$ATTESTED"; then
  echo "$file: attested by release.yml at $ref"
  exit 0
fi
echo "$file: no attestations found" >&2
exit 1
`

/** The directory a reader downloads a release's files to, and the fake gh. */
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'attestation-'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/gh'), fakeGh)
  chmodSync(join(dir, 'bin/gh'), 0o755)
  for (const file of scripts)
    writeFileSync(join(dir, file), `/* ${file} as release.yml built it */\n`)
  // SRI.txt as release.yml writes it, with sri.sh on the files in the
  // directory, and attested together with them.
  const sri = Bun.spawnSync(['bash', join(root, '.github/scripts/sri.sh'), ...scripts], {
    cwd: dir,
  })
  expect(sri.exitCode).toBe(0)
  writeFileSync(join(dir, 'SRI.txt'), sri.stdout)
  const digests = [...scripts, 'SRI.txt'].map((file) =>
    new Bun.CryptoHasher('sha256').update(readFileSync(join(dir, file))).digest('hex'),
  )
  writeFileSync(join(dir, 'attested'), `${digests.join('\n')}\n`)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Runs a check of a file, as a reader pastes it into a shell, without
 * `set -e`, so that the check itself fails when any of its steps does.
 *
 * @param check - The check's commands.
 * @param file - The file's name in the release.
 * @returns The check's exit code.
 */
const run = (check: string, file: string): number =>
  Bun.spawnSync(['bash', '-c', check.replaceAll('<version>', version).replaceAll('<file>', file)], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      ATTESTED: join(dir, 'attested'),
    },
  }).exitCode

/**
 * Every check that the repository's Markdown files show.
 *
 * @returns Each check's file and commands.
 */
const checks = (): (readonly [string, string])[] =>
  markdownFiles().flatMap((path) => checksIn(path).map((check) => [path, check] as const))

describe('the repository’s files', () => {
  it('show how to check a release’s files in docs/ci-and-hooks.md, as commands to run', () => {
    expect(checksIn('docs/ci-and-hooks.md')).not.toEqual([])
  })

  it('name the signing workflow and the release’s tag in every check of a file', () => {
    expect(markdownFiles()).toContain('README.md')
    expect(markdownFiles()).toContain('SECURITY.md')
    expect(markdownFiles()).toContain('docs/security.md')
    const loose = markdownFiles().flatMap((path) =>
      commandsIn(read(path))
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

  it('show every gh attestation verify as part of a check to run', () => {
    const loose = markdownFiles().filter(
      (path) => commandsIn(read(path)).length !== checksIn(path).flatMap(commandsIn).length,
    )
    expect(loose).toEqual([])
  })
})

describe('every check of a release’s file that the repository’s files show', () => {
  it('accepts each file of the release under its own name', () => {
    const failed = checks().flatMap(([path, check]) =>
      scripts.filter((file) => run(check, file) !== 0).map((file) => `${path}: ${file}`),
    )
    expect(failed).toEqual([])
  })

  it('rejects a genuine file of the release under another file’s name, as the overlay’s under the Matomo add-on’s', () => {
    writeFileSync(
      join(dir, 'kntnt-engagement-metrics-matomo.min.js'),
      readFileSync(join(dir, 'kntnt-engagement-metrics-overlay.min.js')),
    )
    const passed = checks()
      .filter(([, check]) => run(check, 'kntnt-engagement-metrics-matomo.min.js') === 0)
      .map(([path]) => path)
    expect(passed).toEqual([])
  })

  it('rejects an SRI.txt that the release did not attest, made to list a file under another name', () => {
    const overlay = readFileSync(join(dir, 'kntnt-engagement-metrics-overlay.min.js'))
    writeFileSync(join(dir, 'kntnt-engagement-metrics-matomo.min.js'), overlay)
    const sri = Bun.spawnSync(['bash', join(root, '.github/scripts/sri.sh'), ...scripts], {
      cwd: dir,
    })
    expect(sri.exitCode).toBe(0)
    writeFileSync(join(dir, 'SRI.txt'), sri.stdout)
    const passed = checks()
      .filter(([, check]) => run(check, 'kntnt-engagement-metrics-matomo.min.js') === 0)
      .map(([path]) => path)
    expect(passed).toEqual([])
  })
})
