import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWorkflow } from './workflow.js'

/**
 * `.github/scripts/sri.sh`, which writes the SRI hashes of a release's
 * script-tag files to SRI.txt. A site copies a hash from there into
 * `integrity`, and Chromium runs a script whose hash it cannot parse as if
 * it had none, so a line without a well-formed SHA-384 must stop the
 * release rather than be attested and attached.
 */

const script = join(import.meta.dir, '../../.github/scripts/sri.sh')

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sri-'))
  mkdirSync(join(root, 'files'))
  mkdirSync(join(root, 'bin'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/**
 * Runs the script on files in the temporary directory.
 *
 * @param files - The files' names, in `files/`.
 * @param path - Directories to search before the usual PATH, for a fake openssl.
 * @returns Its exit code, its output and its errors.
 */
const sri = (
  files: string[],
  path: string[] = [],
): { readonly code: number; readonly stdout: string; readonly stderr: string } => {
  const run = Bun.spawnSync(['bash', script, ...files.map((file) => join('files', file))], {
    cwd: root,
    env: { ...process.env, PATH: [...path, process.env.PATH].join(':') },
  })
  return { code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() }
}

/**
 * Puts a fake openssl first on the PATH.
 *
 * @param body - Its script, after the shebang.
 * @returns The directory to put first.
 */
const fakeOpenssl = (body: string): string => {
  writeFileSync(join(root, 'bin/openssl'), `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(join(root, 'bin/openssl'), 0o755)
  return join(root, 'bin')
}

describe('sri.sh', () => {
  it('writes each file’s name and its SHA-384 in base64, as SRI has it', () => {
    // The SHA-384 of "abc" from FIPS 180-2, cb00753f…c825a7, in base64.
    writeFileSync(join(root, 'files/a.min.js'), 'abc')
    writeFileSync(join(root, 'files/b.min.js'), 'abc')
    const { code, stdout } = sri(['a.min.js', 'b.min.js'])
    expect(code).toBe(0)
    const hash = 'sha384-ywB1P0WjXou1oD1pmsZQBycsMqsO3tFjGotgWkP/W+2AhgcroefMI1i67KE0yCWn'
    expect(stdout).toBe(`a.min.js ${hash}\nb.min.js ${hash}\n`)
  })

  it('fails, writing no line, when hashing fails', () => {
    writeFileSync(join(root, 'files/a.min.js'), 'abc')
    const { code, stdout, stderr } = sri(['a.min.js'], [fakeOpenssl('exit 1')])
    expect(code).not.toBe(0)
    expect(stdout).toBe('')
    expect(stderr).toContain('a.min.js')
  })

  it('fails when the digest is not a SHA-384 in base64', () => {
    writeFileSync(join(root, 'files/a.min.js'), 'abc')
    for (const digest of ['', 'short', `${'A'.repeat(63)}*`, 'A'.repeat(88)]) {
      const { code, stdout } = sri(['a.min.js'], [fakeOpenssl(`printf '%s' '${digest}'`)])
      expect(code).not.toBe(0)
      expect(stdout).toBe('')
    }
  })

  it('fails without a file', () => {
    expect(sri([]).code).not.toBe(0)
  })
})

describe('release.yml', () => {
  it('writes SRI.txt with sri.sh in the publish job, as the dry run does', () => {
    const collect = readWorkflow('release.yml').jobs?.publish?.steps?.find(({ run }) =>
      run?.includes('SRI.txt'),
    )
    expect(collect?.run).toContain('.github/scripts/sri.sh *.min.js > SRI.txt')
  })
})
