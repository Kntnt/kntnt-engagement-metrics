import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `.github/scripts/on-main.sh`, which release.yml's version job runs before
 * a release, so that a tag on a commit that `main` does not have, pushed by
 * mistake, publishes nothing. It runs here in a throwaway repository whose
 * `origin/main` the test sets.
 */

const script = join(import.meta.dir, '../../.github/scripts/on-main.sh')

let repo: string

/**
 * The environment of git and of the script: the user's own git settings,
 * such as commit signing or hooks, are left out. So is every variable that
 * names a repository, such as the GIT_DIR that git gives a hook run from a
 * worktree: git would then work in that repository instead of the
 * throwaway one, move its branches and make it bare.
 */
const env = (): Record<string, string | undefined> => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GITHUB_SHA: undefined,
})

/**
 * Runs git in the throwaway repository.
 *
 * @param args - Its arguments.
 * @returns What it printed, trimmed.
 */
const git = (...args: string[]): string => {
  const run = Bun.spawnSync(['git', ...args], { cwd: repo, env: env() })
  expect(run.exitCode).toBe(0)
  return run.stdout.toString().trim()
}

/**
 * Makes a commit on the branch checked out.
 *
 * @param message - Its message, also written to a file.
 * @returns Its SHA.
 */
const commit = (message: string): string => {
  writeFileSync(join(repo, 'file.txt'), `${message}\n`)
  git('add', 'file.txt')
  git('commit', '-q', '-m', message)
  return git('rev-parse', 'HEAD')
}

/**
 * Runs the script in the repository's root.
 *
 * @param args - Its arguments.
 * @param extra - Variables to add to its environment.
 * @returns Its exit code and its output.
 */
const check = (
  args: string[],
  extra: Record<string, string> = {},
): { readonly code: number; readonly output: string } => {
  const run = Bun.spawnSync(['bash', script, ...args], { cwd: repo, env: { ...env(), ...extra } })
  return { code: run.exitCode, output: `${run.stdout.toString()}${run.stderr.toString()}` }
}

/** The commits of the repository: two on main, and one on a branch beside it. */
let first: string
let tip: string
let beside: string

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'on-main-'))
  git('init', '-q', '-b', 'main')
  first = commit('first')
  tip = commit('second')
  git('checkout', '-q', '-b', 'integration')
  beside = commit('beside')
  // As a checkout with fetch-depth: 0 has main, under the remote's name.
  git('update-ref', 'refs/remotes/origin/main', tip)
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('on-main.sh', () => {
  it('passes for the commit at the tip of main and for one before it', () => {
    expect(check([tip]).code).toBe(0)
    expect(check([first]).code).toBe(0)
  })

  it('fails, saying why, for a commit that main does not have', () => {
    const { code, output } = check([beside])
    expect(code).toBe(1)
    expect(output).toContain(`::error::${beside} is not on main`)
  })

  it('checks the commit in GITHUB_SHA when given none', () => {
    expect(check([], { GITHUB_SHA: tip }).code).toBe(0)
    expect(check([], { GITHUB_SHA: beside }).code).toBe(1)
  })

  it('fails when the checkout has no origin/main to check against', () => {
    git('update-ref', '-d', 'refs/remotes/origin/main')
    const { code, output } = check([tip])
    expect(code).toBe(1)
    expect(output).toContain('origin/main')
  })

  it('fails when the commit is not in the checkout', () => {
    const { code, output } = check(['0'.repeat(40)])
    expect(code).toBe(1)
    expect(output).toContain('0'.repeat(40))
  })

  it('fails without a commit to check', () => {
    expect(check([]).code).not.toBe(0)
  })
})
