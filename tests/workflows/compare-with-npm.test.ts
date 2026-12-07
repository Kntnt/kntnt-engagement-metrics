import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `.github/scripts/compare-with-npm.sh`, which release.yml runs before it
 * publishes, so that a re-run that skips a version already on npm finds
 * npm's package to be the one this run packs, every file of it, and the
 * script-tag files attached to the release the bytes npm has (#51). It runs
 * here against a fake `npm` that serves tarballs made by the test.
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
 * A fake npm. `npm view <name>@<version> version` answers as the real one
 * does with `--json`: the version for the specs listed in `published`, an
 * error with the code E404 for other specs, and an error with another code
 * for the specs listed in `down`, as in an outage. `npm pack <spec> --pack-destination <dir>` copies
 * the tarball the test made for the spec's name into the directory, and
 * `npm pack` without a spec packs every file of the current directory, as
 * the real one packs those of a package.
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

  it('fails when npm has the version but its tarball cannot be fetched', () => {
    writeFileSync(join(root, 'npm/published'), '@kntnt/engagement-metrics-overlay@2.0.0\n')
    expect(compare().code).not.toBe(0)
  })
})
