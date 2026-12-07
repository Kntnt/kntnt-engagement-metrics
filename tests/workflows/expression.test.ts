import { describe, expect, it } from 'bun:test'
import { evaluate } from './expression.js'

describe('evaluate', () => {
  const contexts = {
    github: { event_name: 'workflow_dispatch', ref: 'refs/tags/v2.1.0' },
    inputs: { 'dry-run': false },
  }

  it('reads context paths, also with a hyphen, and null where there is none', () => {
    expect(evaluate('github.ref', contexts)).toBe('refs/tags/v2.1.0')
    expect(evaluate('inputs.dry-run', contexts)).toBe(false)
    expect(evaluate('inputs.dry-run', { github: {} })).toBeNull()
  })

  it('reads an expression also inside the syntax that marks it', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub's syntax, not a template.
    expect(evaluate("${{ github.event_name == 'workflow_dispatch' }}", contexts)).toBe(true)
  })

  it('binds ! tighter than ==, == tighter than &&, and && tighter than ||', () => {
    expect(evaluate('!inputs.dry-run == true', contexts)).toBe(true)
    expect(evaluate("github.event_name == 'release' || true && false", contexts)).toBe(false)
    expect(evaluate("(github.event_name == 'release' || true) && false", contexts)).toBe(false)
    expect(evaluate('false && false || true', contexts)).toBe(true)
  })

  it('compares strings and tests prefixes without regard to case, as GitHub does', () => {
    expect(evaluate("github.event_name == 'WORKFLOW_DISPATCH'", contexts)).toBe(true)
    expect(evaluate("github.event_name != 'release'", contexts)).toBe(true)
    expect(evaluate("startsWith(github.ref, 'refs/tags/V')", contexts)).toBe(true)
    expect(evaluate("startsWith(github.ref, 'refs/heads/')", contexts)).toBe(false)
  })

  it('reads a missing input as false', () => {
    expect(evaluate('!inputs.dry-run', { inputs: {} })).toBe(true)
  })

  it('reads cancelled() as in a run that is not cancelled, as ci.yml uses it', () => {
    expect(evaluate('!cancelled()', contexts)).toBe(true)
  })

  it('throws on what it cannot read, rather than guess', () => {
    for (const status of ['success()', 'always()', 'failure()']) {
      expect(() => evaluate(status, contexts)).toThrow()
    }
    expect(() => evaluate('contains(github.ref, 1)', contexts)).toThrow()
    expect(() => evaluate("github.ref == 'a' &&", contexts)).toThrow()
    expect(() => evaluate('github.ref == true', contexts)).toThrow()
    expect(() => evaluate("github.ref > 'a'", contexts)).toThrow()
  })
})
