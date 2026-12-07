import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `.github/scripts/compare-with-npm.sh`, which release.yml runs before it
 * publishes, so that the script-tag files attached to a release are the
 * bytes npm has also when a re-run skips a version already there (#51). It
 * runs here against a fake `npm` that serves tarballs made by the test.
 */

const script = join(import.meta.dir, '../../.github/scripts/compare-with-npm.sh')

/** Each package's directory, npm name and script-tag file. */
const packages = [
  ['core', '@kntnt/engagement-metrics', 'kntnt-engagement-metrics.min.js'],
  ['matomo', '@kntnt/engagement-metrics-matomo', 'kntnt-engagement-metrics-matomo.min.js'],
  ['gtag', '@kntnt/engagement-metrics-gtag', 'kntnt-engagement-metrics-gtag.min.js'],
  ['overlay', '@kntnt/engagement-metrics-overlay', 'kntnt-engagement-metrics-overlay.min.js'],
] as const

/**
 * A fake npm. `npm view <name>@<version> version` succeeds for the specs
 * listed in `published`. `npm pack <spec> --pack-destination <dir>` copies
 * the tarball the test made for the spec's name into the directory.
 */
const fakeNpm = `#!/usr/bin/env bash
set -euo pipefail
command=$1
shift
spec=""
dest=.
while [ "$#" -gt 0 ]; do
  case "$1" in
    --pack-destination) dest=$2; shift ;;
    -*) ;;
    *) [ -z "$spec" ] && spec=$1 ;;
  esac
  shift
done
case "$command" in
  view) grep -qxF "$spec" "$FAKE_NPM/published" && echo "\${spec##*@}" ;;
  pack)
    file=$(echo "\${spec%@*}" | tr '/@' '__').tgz
    cp "$FAKE_NPM/$file" "$dest/$file"
    echo "$file"
    ;;
  *) exit 1 ;;
esac
`

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'compare-with-npm-'))
  mkdirSync(join(root, 'bin'))
  mkdirSync(join(root, 'npm'))
  writeFileSync(join(root, 'bin/npm'), fakeNpm)
  chmodSync(join(root, 'bin/npm'), 0o755)
  writeFileSync(join(root, 'npm/published'), '')
  for (const [dir, name, file] of packages) {
    mkdirSync(join(root, 'repo/packages', dir, 'dist'), { recursive: true })
    writeFileSync(join(root, 'repo/packages', dir, 'package.json'), JSON.stringify({ name }))
    writeFileSync(join(root, 'repo/packages', dir, 'dist', file), `built ${file}\n`)
  }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/**
 * Puts a version of a package on the fake npm, as a tarball laid out as
 * npm lays one out: the files under `package/`.
 *
 * @param name - The package's name.
 * @param files - Paths inside the package, and their contents.
 */
const publish = (name: string, files: Record<string, string>): void => {
  const staging = join(root, 'staging', name)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(staging, 'package', path, '..'), { recursive: true })
    writeFileSync(join(staging, 'package', path), content)
  }
  const tarball = join(root, 'npm', `${name.replace(/[/@]/g, '_')}.tgz`)
  const tar = Bun.spawnSync(['tar', '-czf', tarball, '-C', staging, 'package'])
  expect(tar.exitCode).toBe(0)
  writeFileSync(join(root, 'npm/published'), `${name}@2.0.0\n`, { flag: 'a' })
}

/**
 * Runs the script for version 2.0.0, in the fake repository's root.
 *
 * @returns Its exit code and its output.
 */
const compare = (): { readonly code: number; readonly output: string } => {
  const run = Bun.spawnSync(['bash', script, '2.0.0'], {
    cwd: join(root, 'repo'),
    env: {
      ...process.env,
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      FAKE_NPM: join(root, 'npm'),
    },
  })
  return { code: run.exitCode, output: `${run.stdout.toString()}${run.stderr.toString()}` }
}

describe('compare-with-npm.sh', () => {
  it('passes when no version is on npm yet, which this run then publishes', () => {
    expect(compare().code).toBe(0)
  })

  it('passes when the files on npm are the bytes this run built', () => {
    for (const [, name, file] of packages) publish(name, { [`dist/${file}`]: `built ${file}\n` })
    expect(compare().code).toBe(0)
  })

  it('fails, naming the file, when one file on npm differs', () => {
    for (const [, name, file] of packages) {
      const content = name.endsWith('-gtag') ? 'other bytes\n' : `built ${file}\n`
      publish(name, { [`dist/${file}`]: content })
    }
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('kntnt-engagement-metrics-gtag.min.js')
    expect(output).not.toContain('kntnt-engagement-metrics-matomo.min.js differs')
  })

  it('fails when npm’s tarball lacks the file', () => {
    publish('@kntnt/engagement-metrics', { 'README.md': 'no script-tag file\n' })
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('kntnt-engagement-metrics.min.js')
  })

  it('fails when npm has the version but its tarball cannot be fetched', () => {
    writeFileSync(join(root, 'npm/published'), '@kntnt/engagement-metrics-overlay@2.0.0\n')
    expect(compare().code).not.toBe(0)
  })
})
