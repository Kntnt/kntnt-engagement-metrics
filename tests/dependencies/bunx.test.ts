import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readWorkflow, workflowFiles } from '../workflows/workflow.js'

/**
 * `bunx` runs a tool from `node_modules/.bin` when it is there, and otherwise
 * installs the npm package of the same name, at its latest version, and runs
 * that. The package need not be the tool: the Git hook's `bunx biome`, in a
 * worktree without `node_modules`, installed and ran `biome`, an unrelated
 * package, where Biome is `@biomejs/biome` (#52). Neither is in `bun.lock`.
 * Every `bunx` in the hooks, the scripts and the workflows therefore says
 * `--no-install`, so that a missing tool fails instead of being fetched.
 */

const root = join(import.meta.dir, '../..')

/**
 * The `bunx` calls in a command that do not say `--no-install`.
 *
 * @param command - A shell command, or several.
 * @returns Each such call, with the flags before its tool.
 */
const installing = (command: string): string[] =>
  [...command.matchAll(/\bbunx((?:\s+--?[\w-]+)*)/g)]
    .filter(([, flags = '']) => !/(^|\s)--no-install\b/.test(flags))
    .map(([call]) => call)

/** The Git hooks and their install script, in `.githooks/`, which run lefthook (#59). */
const hookScripts = (): string[] =>
  readdirSync(join(root, '.githooks')).map((name) =>
    readFileSync(join(root, '.githooks', name), 'utf8'),
  )

/** The hooks' commands, from `lefthook.yml`. */
const hookCommands = (): string[] => {
  const config = Bun.YAML.parse(readFileSync(join(root, 'lefthook.yml'), 'utf8')) as Record<
    string,
    { readonly commands?: Readonly<Record<string, { readonly run?: string }>> }
  >
  return Object.values(config).flatMap(({ commands = {} }) =>
    Object.values(commands).map(({ run = '' }) => run),
  )
}

/** The scripts of the root's and each package's `package.json`. */
const scripts = (): string[] =>
  ['.', ...readdirSync(join(root, 'packages')).map((name) => `packages/${name}`)].flatMap((dir) => {
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
      readonly scripts?: Readonly<Record<string, string>>
    }
    return Object.values(manifest.scripts ?? {})
  })

/** The `run` of every step of every workflow. */
const workflowRuns = (): string[] =>
  workflowFiles().flatMap((file) =>
    Object.values(readWorkflow(file).jobs ?? {}).flatMap(({ steps = [] }) =>
      steps.map(({ run = '' }) => run),
    ),
  )

describe('bunx', () => {
  it('finds a call without --no-install, and none with it', () => {
    expect(installing('bunx biome check .')).toEqual(['bunx'])
    expect(installing('bun run build && bunx --bun playwright test')).toEqual(['bunx --bun'])
    expect(installing('bunx --no-install biome check .')).toEqual([])
    expect(installing('bunx --bun --no-install playwright test')).toEqual([])
  })

  it('installs nothing in the Git hooks', () => {
    expect(hookCommands().flatMap(installing)).toEqual([])
    expect(hookScripts().flatMap(installing)).toEqual([])
  })

  it('installs nothing in the scripts', () => {
    expect(scripts().flatMap(installing)).toEqual([])
  })

  it('installs nothing in the workflows', () => {
    expect(workflowRuns().flatMap(installing)).toEqual([])
  })
})
