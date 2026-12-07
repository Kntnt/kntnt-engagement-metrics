import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'

/**
 * Every package's script-tag file and ESM entry are ASCII only. A classic
 * script served without a charset, as a self-hosted file often is, is
 * decoded in the page's encoding. A raw non-ASCII character, such as one in
 * a regular expression, then fails to parse on a page in windows-1252 or
 * Shift_JIS, and nothing in the file runs. Bun's bundler may write the `\u`
 * escapes of a string or a regular expression literal as raw characters, so
 * an escape in the source is not enough (`letters.ts`).
 *
 * Each entry is built here as its package's build script builds it, so that
 * `bun test` catches a change before CI's build does.
 */

const packagesDir = join(import.meta.dir, '../../packages')

/** Every package's entry points: `iife.ts` minified, `index.ts` as ESM. */
const entries = [...new Bun.Glob('*/src/{iife,index}.ts').scanSync(packagesDir)].sort()

/**
 * The first byte above 0x7F in `code`, with the text around it, or
 * undefined if there is none.
 */
const firstNonAscii = (code: Uint8Array) => {
  const at = code.findIndex((byte) => byte > 0x7f)
  if (at < 0) return
  return { at, around: new TextDecoder().decode(code.slice(Math.max(0, at - 30), at + 30)) }
}

describe('the built files', () => {
  it('include the script-tag file and the ESM entry of all four packages', () => {
    expect(entries).toHaveLength(8)
  })

  for (const entry of entries) {
    it(`built from ${entry}, hold ASCII only`, async () => {
      const iife = entry.endsWith('iife.ts')
      const built = await Bun.build({
        entrypoints: [join(packagesDir, entry)],
        target: 'browser',
        format: iife ? 'iife' : 'esm',
        minify: iife,
      })
      expect(built.success).toBe(true)
      for (const output of built.outputs) {
        expect(firstNonAscii(new Uint8Array(await output.arrayBuffer()))).toBeUndefined()
      }
    })
  }
})
