import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The Git hooks in `.githooks/`, and `.githooks/install.sh`, which the root's
 * `prepare` script runs on `bun install` (#59). lefthook's own hooks named
 * the lefthook of the checkout that installed them last, and let a commit
 * through unchecked when it was gone, as after the worktree that installed
 * them was removed. These hooks run the lefthook of the checkout that commits
 * and stop without it, and only the main checkout points Git at them. Each
 * test runs in a throwaway repository, with a stub in the place of lefthook.
 */

const root = join(import.meta.dir, '../..')

let dir: string
let repo: string

/**
 * The environment of git: the user's own git settings, such as commit signing
 * or hooks, are left out. So is every variable that names a repository, such
 * as the GIT_DIR that git gives a hook: git would then work in that
 * repository instead of the throwaway one.
 */
const env = (): Record<string, string | undefined> => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
})

/**
 * Runs a command.
 *
 * @param cwd - The directory to run it in.
 * @param command - The command and its arguments.
 * @returns Its exit code and its output.
 */
const run = (
  cwd: string,
  ...command: string[]
): { readonly code: number; readonly output: string } => {
  const result = Bun.spawnSync(command, { cwd, env: env() })
  return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}

/**
 * Runs git, and expects it to succeed.
 *
 * @param cwd - The checkout to run it in.
 * @param args - Its arguments.
 * @returns What it printed, trimmed.
 */
const git = (cwd: string, ...args: string[]): string => {
  const result = run(cwd, 'git', ...args)
  expect(result.code).toBe(0)
  return result.output.trim()
}

/** Runs `.githooks/install.sh` in a checkout, as `bun install` does. */
const install = (cwd: string): { readonly code: number; readonly output: string } =>
  run(cwd, 'sh', '.githooks/install.sh')

/**
 * Puts a stub of lefthook in a checkout's `node_modules`, as `bun install`
 * puts lefthook there. It writes its arguments to `lefthook.log` and
 * succeeds.
 *
 * @param cwd - The checkout.
 */
const stubLefthook = (cwd: string): void => {
  mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true })
  const bin = join(cwd, 'node_modules/.bin/lefthook')
  writeFileSync(bin, '#!/bin/sh\necho "$@" >> lefthook.log\n')
  chmodSync(bin, 0o755)
}

/** What the stub of lefthook in a checkout was run with, one run a line. */
const calls = (cwd: string): string[] => {
  const log = join(cwd, 'lefthook.log')
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
}

/**
 * Commits a change to a file.
 *
 * @param cwd - The checkout to commit in.
 * @returns Git's exit code and its output.
 */
const commit = (cwd: string): { readonly code: number; readonly output: string } => {
  writeFileSync(join(cwd, 'file.txt'), `${Math.random()}\n`)
  git(cwd, 'add', 'file.txt')
  return run(cwd, 'git', 'commit', '-q', '-m', 'Change')
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hooks-'))
  repo = join(dir, 'main')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  cpSync(join(root, '.githooks'), join(repo, '.githooks'), { recursive: true })
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\nlefthook.log\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'First')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('install.sh', () => {
  it('points Git at .githooks from the main checkout', () => {
    expect(install(repo).code).toBe(0)
    expect(git(repo, 'config', '--get', 'core.hooksPath')).toBe('.githooks')
  })

  it('leaves the hooks alone from a linked worktree, which shares the main checkout’s configuration', () => {
    git(repo, 'worktree', 'add', '-q', join(dir, 'worktree'))
    expect(install(join(dir, 'worktree')).code).toBe(0)
    expect(run(repo, 'git', 'config', '--get', 'core.hooksPath').output).toBe('')
  })

  it('removes the hooks that lefthook wrote, and keeps others', () => {
    const hooks = join(repo, '.git/hooks')
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\ncall_lefthook()\n{\n  lefthook "$@"\n}\n')
    writeFileSync(join(hooks, 'pre-push'), '#!/bin/sh\ncall_lefthook()\n{\n  lefthook "$@"\n}\n')
    writeFileSync(join(hooks, 'post-merge'), '#!/bin/sh\necho mine\n')
    expect(install(repo).code).toBe(0)
    expect(existsSync(join(hooks, 'pre-commit'))).toBe(false)
    expect(existsSync(join(hooks, 'pre-push'))).toBe(false)
    expect(existsSync(join(hooks, 'post-merge'))).toBe(true)
  })

  it('does nothing outside a Git checkout, as when the package is unpacked from a tarball', () => {
    const unpacked = join(dir, 'unpacked')
    cpSync(join(root, '.githooks'), join(unpacked, '.githooks'), { recursive: true })
    expect(install(unpacked).code).toBe(0)
  })

  it('is what the root’s prepare script runs', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      readonly scripts: Readonly<Record<string, string>>
    }
    expect(manifest.scripts.prepare).toBe('sh .githooks/install.sh')
  })
})

describe('pre-commit', () => {
  beforeEach(() => {
    expect(install(repo).code).toBe(0)
  })

  it('runs lefthook’s pre-commit, without letting lefthook write hooks of its own', () => {
    stubLefthook(repo)
    expect(commit(repo).code).toBe(0)
    expect(calls(repo)).toEqual(['run pre-commit --no-auto-install'])
  })

  it('stops the commit without lefthook, and says to run bun install', () => {
    const before = git(repo, 'rev-parse', 'HEAD')
    const result = commit(repo)
    expect(result.code).not.toBe(0)
    expect(result.output).toContain('bun install')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
  })

  it('runs the lefthook of the worktree that commits, and stops in one without it', () => {
    stubLefthook(repo)
    const worktree = join(dir, 'worktree')
    git(repo, 'worktree', 'add', '-q', worktree)
    expect(commit(worktree).code).not.toBe(0)
    stubLefthook(worktree)
    expect(commit(worktree).code).toBe(0)
    expect(calls(worktree)).toEqual(['run pre-commit --no-auto-install'])
    expect(calls(repo)).toEqual([])
  })
})

describe('pre-push', () => {
  let remote: string

  beforeEach(() => {
    expect(install(repo).code).toBe(0)
    remote = join(dir, 'remote.git')
    git(dir, 'init', '-q', '--bare', remote)
    git(repo, 'remote', 'add', 'origin', remote)
  })

  it('runs lefthook’s pre-push with the remote that Git gives the hook', () => {
    stubLefthook(repo)
    expect(run(repo, 'git', 'push', '-q', 'origin', 'main').code).toBe(0)
    expect(calls(repo)).toEqual([`run pre-push --no-auto-install origin ${remote}`])
  })

  it('stops the push without lefthook, and says to run bun install', () => {
    const result = run(repo, 'git', 'push', '-q', 'origin', 'main')
    expect(result.code).not.toBe(0)
    expect(result.output).toContain('bun install')
    expect(run(remote, 'git', 'rev-parse', '--verify', '-q', 'main').code).not.toBe(0)
  })
})
