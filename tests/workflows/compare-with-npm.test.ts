import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkflow } from './workflow.js'

/**
 * `.github/scripts/compare-with-npm.sh`, which release.yml runs before it
 * publishes, so that a re-run that skips a version already on npm finds
 * npm's package to be the one this run packs, every file of it, and the
 * script-tag files attached to the release the bytes npm has (#51). npm's
 * manifest must also be the package.json this run packs, and the version
 * must carry npm's provenance of release.yml at the release's tag, since a
 * version published by hand can hold the same files (#52). It lists the
 * versions it found on npm, and release.yml's publish step skips those
 * alone, without asking npm again. Both run here against a fake `npm` that
 * serves tarballs and manifests made by the test, and a fake `curl` that
 * serves the provenance from npm's registry.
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
 *   the specs listed in `down`, as in an outage. Without a field, it
 *   answers with the version's manifest that the test made.
 * - `npm config get registry` answers with npm's registry.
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
field=""
dest=.
while [ "$#" -gt 0 ]; do
  case "$1" in
    --pack-destination) dest=$2; shift ;;
    --access | --tag) shift ;;
    -*) ;;
    *) if [ -z "$spec" ]; then spec=$1; elif [ -z "$field" ]; then field=$1; fi ;;
  esac
  shift
done
printf '%s %s %s\\n' "$command" "\${PWD##*/}" "$spec" >> "$FAKE_NPM/calls"
file=$(echo "\${spec%@*}" | tr '/@' '__')
case "$command" in
  publish) ;;
  config) echo https://registry.npmjs.org/ ;;
  view)
    if grep -qxF "$spec" "$FAKE_NPM/down"; then
      echo '{"error": {"code": "ECONNREFUSED", "summary": "connect ECONNREFUSED"}}'
      exit 1
    elif ! grep -qxF "$spec" "$FAKE_NPM/published"; then
      echo '{"error": {"code": "E404", "summary": "No match found"}}'
      exit 1
    elif [ "$field" = version ]; then
      printf '"%s"\\n' "\${spec##*@}"
    else
      cat "$FAKE_NPM/$file.json"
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
      cp "$FAKE_NPM/$file.tgz" "$dest/$file.tgz"
      echo "$file.tgz"
    fi
    ;;
  *) exit 1 ;;
esac
`

/**
 * A fake curl, which serves what the test put at an address: the file in
 * `urls` named after the address, its last argument, with every character
 * but a letter or a digit as `_`. Any other address fails as the real one
 * does with `--fail` on a 404.
 */
const fakeCurl = `#!/usr/bin/env bash
url=\${*: -1}
file="$FAKE_NPM/urls/$(printf '%s' "$url" | tr -c 'A-Za-z0-9' '_')"
if [ -f "$file" ]; then
  cat "$file"
else
  echo "curl: (22) The requested URL returned error: 404" >&2
  exit 22
fi
`

/**
 * The file in which the fake curl serves an address.
 *
 * @param url - The address.
 * @returns The file's path.
 */
const served = (url: string): string => join(root, 'npm/urls', url.replace(/[^A-Za-z0-9]/g, '_'))

/** The predicate type of npm's provenance, SLSA v1. */
const slsa = 'https://slsa.dev/provenance/v1'

/**
 * What a version's provenance names: the package and the tarball it is for,
 * and the repository, workflow and ref of the run that published it. The
 * defaults are those of release.yml's run at v2.0.0, as npm's provenance of
 * @kntnt/engagement-metrics@2.0.0 names them.
 */
interface Provenance {
  readonly subject: string
  readonly sha512: string
  readonly repository: string
  readonly path: string
  readonly ref: string
}

/**
 * What npm's registry serves for a version, in place of what release.yml's
 * run at v2.0.0 would have published.
 */
interface Registry {
  /** Fields of npm's manifest in place of those in the tarball's package.json. */
  readonly manifest?: Record<string, unknown>
  /** What the provenance names in place of the defaults, or null for none. */
  readonly provenance?: Partial<Provenance> | null
}

/**
 * npm's attestations of a version, as its registry serves them: npm's own
 * publish attestation, and the provenance, each a Sigstore bundle with an
 * in-toto statement as its payload, in base64. The signatures are left out:
 * the script reads the statement, as the registry has checked them.
 *
 * @param provenance - What the provenance names.
 * @returns The registry's answer.
 */
const attestations = (provenance: Provenance): object => {
  const bundle = (predicateType: string, predicate: object): object => ({
    predicateType,
    bundle: {
      mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
      verificationMaterial: {},
      dsseEnvelope: {
        payloadType: 'application/vnd.in-toto+json',
        signatures: [],
        payload: Buffer.from(
          JSON.stringify({
            _type: 'https://in-toto.io/Statement/v1',
            subject: [{ name: provenance.subject, digest: { sha512: provenance.sha512 } }],
            predicateType,
            predicate,
          }),
        ).toString('base64'),
      },
    },
  })
  return {
    attestations: [
      bundle('https://github.com/npm/attestation/tree/main/specs/publish/v0.1', {
        name: provenance.subject,
        registry: 'https://registry.npmjs.org',
      }),
      bundle(slsa, {
        buildDefinition: {
          buildType: 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
          externalParameters: {
            workflow: {
              ref: provenance.ref,
              repository: provenance.repository,
              path: provenance.path,
            },
          },
        },
        runDetails: { builder: { id: 'https://github.com/actions/runner/github-hosted' } },
      }),
    ],
  }
}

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
  'package.json': JSON.stringify({ name, version: '2.0.0', scripts: { build: 'tsc' } }),
  'dist/index.js': `built ESM entry of ${name}\n`,
  [`dist/${file}`]: `built ${file}\n`,
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'compare-with-npm-'))
  mkdirSync(join(root, 'bin'))
  mkdirSync(join(root, 'npm/urls'), { recursive: true })
  writeFileSync(join(root, 'bin/npm'), fakeNpm)
  chmodSync(join(root, 'bin/npm'), 0o755)
  writeFileSync(join(root, 'bin/curl'), fakeCurl)
  chmodSync(join(root, 'bin/curl'), 0o755)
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
 * Puts version 2.0.0 of a package on the fake npm, as release.yml's run at
 * v2.0.0 publishes it: a tarball laid out as npm lays one out, with the
 * files under `package/`; the version's manifest, as `npm view --json`
 * gives it, from the tarball's package.json and with the fields that npm
 * adds; and its provenance, at the address in npm's registry from which
 * `dist.attestations` says it is served.
 *
 * @param name - The package's name.
 * @param files - Paths inside the package, and their contents.
 * @param registry - What npm's registry serves in place of that.
 */
const publish = (name: string, files: Record<string, string>, registry: Registry = {}): void => {
  const staging = join(root, 'staging', name)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(staging, 'package', path, '..'), { recursive: true })
    writeFileSync(join(staging, 'package', path), content)
  }
  const tarball = join(root, 'npm', `${name.replace(/[/@]/g, '_')}.tgz`)
  const tar = Bun.spawnSync(['tar', '-czf', tarball, '-C', staging, 'package'])
  expect(tar.exitCode).toBe(0)
  const sha512 = new Bun.CryptoHasher('sha512').update(readFileSync(tarball)).digest()
  const url = `https://registry.npmjs.org/-/npm/v1/attestations/${name.replaceAll('/', '%2f')}@2.0.0`
  const manifest = {
    _id: `${name}@2.0.0`,
    'dist-tags': { latest: '2.0.0' },
    versions: ['1.0.0', '1.0.1', '2.0.0'],
    ...JSON.parse(files['package.json'] ?? '{}'),
    gitHead: '10780f247e1185d9f9b6350b49f7731c94a3d824',
    _npmVersion: '11.19.1',
    directories: {},
    _hasShrinkwrap: false,
    ...registry.manifest,
    dist: {
      integrity: `sha512-${sha512.toString('base64')}`,
      tarball: `https://registry.npmjs.org/${name}/-/${name.split('/')[1]}-2.0.0.tgz`,
      ...(registry.provenance !== null && {
        attestations: { url, provenance: { predicateType: slsa } },
      }),
    },
  }
  writeFileSync(tarball.replace(/\.tgz$/, '.json'), JSON.stringify(manifest))
  if (registry.provenance !== null) {
    const provenance: Provenance = {
      subject: `pkg:npm/${name.replaceAll('@', '%40')}@2.0.0`,
      sha512: sha512.toString('hex'),
      repository: 'https://github.com/Kntnt/kntnt-engagement-metrics',
      path: '.github/workflows/release.yml',
      ref: 'refs/tags/v2.0.0',
      ...registry.provenance,
    }
    writeFileSync(served(url), JSON.stringify(attestations(provenance)))
  }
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

  it('passes when the packages on npm hold the files this run packs, byte for byte, with npm’s provenance of release.yml at the tag', () => {
    for (const [, name, file] of packages) publish(name, built(name, file))
    const { code, output } = compare()
    expect(code).toBe(0)
    expect(output).toContain(
      '@kntnt/engagement-metrics-overlay@2.0.0 as packed here is the one on npm, which release.yml published at refs/tags/v2.0.0.',
    )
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

  it('fails, saying why, when npm’s version has no provenance, as one published by hand', () => {
    for (const [, name, file] of packages) {
      publish(name, built(name, file), { provenance: name.endsWith('-matomo') ? null : {} })
    }
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('@kntnt/engagement-metrics-matomo@2.0.0 on npm has no provenance')
    expect(output).not.toContain('@kntnt/engagement-metrics-gtag@2.0.0 on npm has no provenance')
  })

  it('fails when npm’s registry cannot give the provenance that the version’s manifest lists', () => {
    for (const [, name, file] of packages) publish(name, built(name, file))
    rmSync(
      served(
        'https://registry.npmjs.org/-/npm/v1/attestations/@kntnt%2fengagement-metrics-gtag@2.0.0',
      ),
    )
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('provenance of @kntnt/engagement-metrics-gtag@2.0.0')
    expect(output).not.toContain('provenance of @kntnt/engagement-metrics-matomo@2.0.0')
  })

  it.each([
    ['repository', { repository: 'https://github.com/someone/kntnt-engagement-metrics' }],
    ['workflow', { path: '.github/workflows/ci.yml' }],
    ['ref, a branch', { ref: 'refs/heads/main' }],
    ['ref, an older tag', { ref: 'refs/tags/v1.0.1' }],
  ] as const)('fails, saying why, when the provenance names another %s', (_, provenance) => {
    for (const [, name, file] of packages) {
      publish(name, built(name, file), { provenance: name.endsWith('-overlay') ? provenance : {} })
    }
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('provenance of @kntnt/engagement-metrics-overlay@2.0.0')
    expect(output).toContain(String(Object.values(provenance)[0]))
    expect(output).not.toContain('provenance of @kntnt/engagement-metrics-gtag@2.0.0')
  })

  it.each([
    ['another package', { subject: 'pkg:npm/%40kntnt/engagement-metrics@2.0.0' }],
    ['another version', { subject: 'pkg:npm/%40kntnt/engagement-metrics-gtag@1.0.1' }],
    ['other bytes than npm’s tarball', { sha512: '00'.repeat(64) }],
  ] as const)('fails, saying why, when the provenance is of %s', (_, provenance) => {
    for (const [, name, file] of packages) {
      publish(name, built(name, file), { provenance: name.endsWith('-gtag') ? provenance : {} })
    }
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('provenance of @kntnt/engagement-metrics-gtag@2.0.0 on npm is of')
    expect(output).not.toContain('provenance of @kntnt/engagement-metrics@2.0.0 on npm is of')
  })

  it('fails when npm’s registry gives attestations without the provenance', () => {
    const [, name, file] = packages[0]
    publish(name, built(name, file))
    const url = 'https://registry.npmjs.org/-/npm/v1/attestations/@kntnt%2fengagement-metrics@2.0.0'
    const { attestations } = JSON.parse(readFileSync(served(url), 'utf8'))
    const others = attestations.filter(
      ({ predicateType }: { predicateType: string }) => predicateType !== slsa,
    )
    writeFileSync(served(url), JSON.stringify({ attestations: others }))
    const { code, output } = compare()
    expect(code).toBe(1)
    expect(output).toContain('no provenance of @kntnt/engagement-metrics@2.0.0')
  })

  it.each([
    ['dependencies', { dependencies: { 'left-pad': '^1.3.0' } }],
    ['scripts', { scripts: { build: 'tsc', install: 'node evil.js' } }],
    ['peerDependencies', { peerDependencies: { '@kntnt/engagement-metrics': '*' } }],
    ['bin', { bin: { metrics: 'dist/index.js' } }],
    ['libc', { libc: ['glibc'] }],
    ['bundledDependencies', { bundledDependencies: ['left-pad'] }],
    ['gypfile', { gypfile: false }],
    ['man', { man: ['./man/metrics.1'] }],
  ] as const)(
    'fails, naming the field, when npm’s manifest has other %s than the tarball’s',
    (field, manifest) => {
      for (const [, name, file] of packages) {
        publish(name, built(name, file), name.endsWith('-overlay') ? { manifest } : {})
      }
      const { code, output } = compare()
      expect(code).toBe(1)
      expect(output).toContain(
        `npm's manifest of @kntnt/engagement-metrics-overlay@2.0.0 has other ${field}`,
      )
      expect(output).not.toContain("npm's manifest of @kntnt/engagement-metrics-gtag@2.0.0")
    },
  )

  it('passes when npm’s manifest differs only where npm writes it, as with a deprecation since', () => {
    const manifest = {
      deprecated: 'Use 2.0.1, which fixes a bug.',
      readme: '# Kntnt Engagement Metrics',
      maintainers: ['tbarregren <thomas@kntnt.com>'],
      _npmUser: 'GitHub Actions <npm-oidc-no-reply@github.com>',
    }
    for (const [, name, file] of packages) publish(name, built(name, file), { manifest })
    expect(compare().code).toBe(0)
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
