import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkflow } from './workflow.js'

/**
 * `.github/scripts/compare-with-npm.sh`, which release.yml runs before it
 * publishes, so that a re-run that skips a version already on npm finds
 * npm's package to be the one this run packs, every file of it, and the
 * script-tag files attached to the release the bytes npm has (#51). It
 * lists the versions it found on npm, and release.yml's publish step skips
 * those alone, without asking npm again. Both run here against a fake `npm`
 * that serves tarballs made by the test.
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
 * A fake npm, which logs each call to `calls`: the command, the directory
 * it runs in and the spec.
 *
 * - `npm view <name>@<version> version` answers as the real one does with
 *   `--json`: the version for the specs listed in `published`, an error
 *   with the code E404 for other specs, and an error with another code for
 *   the specs listed in `down`, as in an outage.
 * - `npm pack <spec> --pack-destination <dir>` copies the tarball the test
 *   made for the spec's name into the directory, and `npm pack` without a
 *   spec packs every file of the current directory, as the real one packs
 *   those of a package.
 * - `npm publish` does nothing but log its call.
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
    --access | --tag) shift ;;
    -*) ;;
    *) [ -z "$spec" ] && spec=$1 ;;
  esac
  shift
done
printf '%s %s %s\\n' "$command" "\${PWD##*/}" "$spec" >> "$FAKE_NPM/calls"
case "$command" in
  publish) ;;
  view)
    if grep -qxF "$spec" "$FAKE_NPM/down"; then
      echo '{"error": {"code": "ECONNREFUSED", "summary": "connect ECONNREFUSED"}}'
      exit 1
    elif grep -qxF "$spec" "$FAKE_NPM/published"; then
      printf '"%s"\\n' "\${spec##*@}"
    else
      echo '{"error": {"code": "E404", "summary": "No match found"}}'
      exit 1
    fi
    ;;
  pack)
    if [ -z "$spec" ]; then
      staging=$(mktemp -d)
      mkdir "$staging/package"
      cp -R . "$staging/package/"
      tar -czf "$dest/local.tgz" -C "$staging" package
      rm -rf "$staging"
      echo local.tgz
    else
      file=$(echo "\${spec%@*}" | tr '/@' '__').tgz
      cp "$FAKE_NPM/$file" "$dest/$file"
      echo "$file"
    fi
    ;;
  *) exit 1 ;;
esac
`

let root: string

/**
 * The files of a package as this run builds it: its manifest, its ESM entry
 * and its script-tag file.
 *
 * @param name - The package's name.
 * @param file - Its script-tag file.
 * @returns Paths inside the package, and their contents.
 */
const built = (name: string, file: string): Record<string, string> => ({
  'package.json': JSON.stringify({ name }),
  'dist/index.js': `built ESM entry of ${name}\n`,
  [`dist/${file}`]: `built ${file}\n`,
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'compare-with-npm-'))
  mkdirSync(join(root, 'bin'))
  mkdirSync(join(root, 'npm'))
  writeFileSync(join(root, 'bin/npm'), fakeNpm)
  chmodSync(join(root, 'bin/npm'), 0o755)
  writeFileSync(join(root, 'npm/published'), '')
  writeFileSync(join(root, 'npm/down'), '')
  writeFileSync(join(root, 'npm/calls'), '')
  mkdirSync(join(root, 'runner'))
  for (const [dir, name, file] of packages) {
    mkdirSync(join(root, 'repo/packages', dir, 'dist'), { recursive: true })
    for (const [path, content] of Object.entries(built(name, file))) {
      writeFileSync(join(root, 'repo/packages', dir, path), content)
    }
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

/** Where the script lists the versions it found on npm, as release.yml has it. */
const list = (): string => join(root, 'runner/on-npm.txt')

/**
 * The environment of the script and the publish step: the fake npm first
 * on the PATH, and the runner's temporary directory.
 *
 * @returns The variables.
 */
const env = (): Record<string, string | undefined> => ({
  ...process.env,
  PATH: `${join(root, 'bin')}:${process.env.PATH}`,
  FAKE_NPM: join(root, 'npm'),
  RUNNER_TEMP: join(root, 'runner'),
})

/**
 * Runs the script for version 2.0.0, in the fake repository's root.
 *
 * @param args - Its arguments after the version, by default the list's path.
 * @returns Its exit code and its output.
 */
const compare = (args: string[] = [list()]): { readonly code: number; readonly output: string } => {
  const run = Bun.spawnSync(['bash', script, '2.0.0', ...args], {
    cwd: join(root, 'repo'),
    env: env(),
  })
  return { code: run.exitCode, output: `${run.stdout.toString()}${run.stderr.toString()}` }
}

/**
 * Runs release.yml's "Publish to npm" step for version 2.0.0, as GitHub runs
 * a step's script, in the fake repository's root.
 *
 * @returns Its exit code, and the calls of npm it made.
 */
const publishStep = (): { readonly code: number; readonly calls: string[] } => {
  const step = readWorkflow('release.yml').jobs?.publish?.steps?.find(
    ({ name }) => name === 'Publish to npm',
  )
  expect(step?.run).toBeDefined()
  writeFileSync(join(root, 'npm/calls'), '')
  const run = Bun.spawnSync(['bash', '-e', '-c', step?.run ?? ''], {
    cwd: join(root, 'repo'),
    env: { ...env(), VERSION: '2.0.0' },
  })
  const calls = readFileSync(join(root, 'npm/calls'), 'utf8').split('\n').filter(Boolean)
  return { code: run.exitCode, calls }
}

describe('compare-with-npm.sh', () => {
  it('passes when no version is on npm yet, which this run then publishes', () => {
    expect(compare().code).toBe(0)
  })

  it('passes when the packages on npm hold the files this run packs, byte for byte', () => {
    for (const [, name, file] of packages) publish(name, built(name, file))
    expect(compare().code).toBe(0)
  })

  it('fails, naming the file, when one script-tag file on npm differs', () => {
    for (const [, name, file] of packages) {
      const content = name.endsWith('-gtag') ? 'other bytes\n' : `built ${file}\n`
      publish(name, { ...built(name, file), [`dist/${file}`]: content })
    }
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('kntnt-engagement-metrics-gtag.min.js')
    expect(output).not.toContain('kntnt-engagement-metrics-matomo.min.js differ')
  })

  it('fails when npm’s tarball lacks the script-tag file', () => {
    const [, name, file] = packages[0]
    const { [`dist/${file}`]: _, ...rest } = built(name, file)
    publish(name, rest)
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('kntnt-engagement-metrics.min.js')
  })

  it('fails, naming the file, when the ESM entry on npm differs', () => {
    const [, name, file] = packages[0]
    publish(name, { ...built(name, file), 'dist/index.js': 'other ESM entry\n' })
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('dist/index.js')
  })

  it('fails when npm’s tarball lacks a file this run packs', () => {
    const [, name, file] = packages[1]
    const { 'dist/index.js': _, ...rest } = built(name, file)
    publish(name, rest)
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('index.js')
  })

  it('fails when npm’s tarball holds a file this run does not pack', () => {
    const [, name, file] = packages[2]
    publish(name, { ...built(name, file), 'dist/extra.js': 'not built here\n' })
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('extra.js')
  })

  it('fails when the manifest on npm differs, as with an added install script', () => {
    const [, name, file] = packages[3]
    const manifest = JSON.stringify({ name, scripts: { postinstall: 'node evil.js' } })
    publish(name, { ...built(name, file), 'package.json': manifest })
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('package.json')
  })

  it('fails when npm cannot say whether it has the version, as in an outage', () => {
    for (const [, name, file] of packages) publish(name, built(name, file))
    writeFileSync(join(root, 'npm/down'), '@kntnt/engagement-metrics-matomo@2.0.0\n')
    const { code, output } = compare()
    expect(code).not.toBe(0)
    expect(output).toContain('@kntnt/engagement-metrics-matomo@2.0.0')
    expect(output).not.toContain('is not on npm')
  })

  it('lists the versions it found on npm, for the publish step to skip', () => {
    const [core, , gtag] = packages
    for (const [, name, file] of [core, gtag]) publish(name, built(name, file))
    expect(compare().code).toBe(0)
    expect(readFileSync(list(), 'utf8')).toBe(
      '@kntnt/engagement-metrics@2.0.0\n@kntnt/engagement-metrics-gtag@2.0.0\n',
    )
  })

  it('lists none when no version is on npm yet', () => {
    writeFileSync(list(), 'left from before\n')
    expect(compare().code).toBe(0)
    expect(readFileSync(list(), 'utf8')).toBe('')
  })

  it('needs a file to list them in', () => {
    expect(compare([]).code).toBe(2)
  })

  it('fails when npm has the version but its tarball cannot be fetched', () => {
    writeFileSync(join(root, 'npm/published'), '@kntnt/engagement-metrics-overlay@2.0.0\n')
    expect(compare().code).not.toBe(0)
  })
})

describe('release.yml’s publish step', () => {
  it('publishes, core first, each version the comparison did not find on npm', () => {
    const [, matomo] = packages
    publish(matomo[1], built(matomo[1], matomo[2]))
    expect(compare().code).toBe(0)
    const { code, calls } = publishStep()
    expect(code).toBe(0)
    expect(calls).toEqual(['publish core ', 'publish gtag ', 'publish overlay '])
  })

  it('does not ask npm again, so a version that appears after the comparison is not skipped', () => {
    expect(compare().code).toBe(0)
    // On npm now, but not compared: npm refuses to publish over it, and
    // the run fails, rather than attach files that were never compared.
    const [core] = packages
    publish(core[1], built(core[1], core[2]))
    const { calls } = publishStep()
    expect(calls.filter((call) => call.startsWith('view'))).toEqual([])
    expect(calls).toContain('publish core ')
  })

  it('fails, publishing nothing, without the comparison’s list', () => {
    const { code, calls } = publishStep()
    expect(code).not.toBe(0)
    expect(calls).toEqual([])
  })
})
