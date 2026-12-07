import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `.github/scripts/security-findings.sh`, which CI's security jobs run on
 * the SARIF files of CodeQL, zizmor and osv-scanner (#49, #51). A high or
 * critical finding is annotated on the run and fails the job when
 * SECURITY_FINDINGS is `fail`. A finding of a lower grade warns, and never
 * fails the job.
 */

const script = join(import.meta.dir, '../../.github/scripts/security-findings.sh')

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'security-findings-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** A finding, as the test writes it to SARIF. */
interface Finding {
  readonly rule: string
  readonly path: string
  readonly line: number
  readonly message: string
  /** CodeQL's and osv-scanner's measure, kept with the rule. */
  readonly score?: string
  /** zizmor's own measure, kept with the result. */
  readonly zizmor?: string
}

/**
 * Writes a SARIF file of one run, its rules among the tool's extensions, as
 * CodeQL keeps them.
 *
 * @param findings - The findings.
 * @returns The file's path.
 */
const sarif = (findings: readonly Finding[]): string => {
  const rules = findings.map(({ rule, score }) => ({
    id: rule,
    properties: score === undefined ? {} : { 'security-severity': score },
  }))
  const results = findings.map(({ rule, path, line, message, zizmor }) => ({
    ruleId: rule,
    message: { text: message },
    locations: [
      { physicalLocation: { artifactLocation: { uri: path }, region: { startLine: line } } },
    ],
    properties: zizmor === undefined ? {} : { 'zizmor/severity': zizmor },
  }))
  const file = join(root, 'results.sarif')
  const run = { tool: { driver: { name: 'tool', rules: [] }, extensions: [{ rules }] }, results }
  writeFileSync(file, JSON.stringify({ runs: [run] }))
  return file
}

/**
 * Runs the script on findings.
 *
 * @param findings - The findings.
 * @param mode - SECURITY_FINDINGS.
 * @returns Its exit code, its output and the job's summary.
 */
const list = (
  findings: readonly Finding[],
  mode = 'fail',
): { readonly code: number; readonly output: string; readonly summary: string } => {
  const summary = join(root, 'summary.md')
  writeFileSync(summary, '')
  const run = Bun.spawnSync(['bash', script, 'CodeQL', sarif(findings)], {
    cwd: root,
    env: {
      ...process.env,
      SECURITY_FINDINGS: mode,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_WORKSPACE: root,
    },
  })
  return {
    code: run.exitCode,
    output: run.stdout.toString(),
    summary: readFileSync(summary, 'utf8'),
  }
}

/**
 * Reads a row of a Markdown table as GitHub's renderer splits it into
 * cells: at each `|` without a backslash before it. A backslash before an
 * ASCII punctuation character shows the character itself (CommonMark,
 * *Backslash escapes*). Any other punctuation could be read as Markdown,
 * such as emphasis, a link, a code span or HTML, so it is returned apart.
 *
 * @param row - The row, from its first `|` to its last.
 * @returns The text each cell shows, and the punctuation left unescaped.
 */
const readRow = (row: string): { readonly cells: string[]; readonly bare: string[] } => {
  const cells: string[] = []
  const bare: string[] = []
  let cell = ''
  for (const [token] of row.matchAll(/\\[!-/:-@[-`{-~]|./gsu)) {
    if (token === '|') {
      cells.push(cell.trim())
      cell = ''
    } else if (token.startsWith('\\') && token.length === 2) {
      cell += token[1]
    } else {
      if (/[!-/:-@[-`{-~]/u.test(token)) bare.push(token)
      cell += token
    }
  }
  return { cells: cells.slice(1), bare }
}

const high: Finding = { rule: 'js/high', path: 'a.ts', line: 3, message: 'High', score: '7.5' }
const medium: Finding = {
  rule: 'js/medium',
  path: 'b.ts',
  line: 4,
  message: 'Medium',
  score: '5.0',
}
const low: Finding = { rule: 'js/low', path: 'c.ts', line: 5, message: 'Low', score: '2.1' }

describe('security-findings.sh', () => {
  it('fails on a high finding, annotated as an error, when SECURITY_FINDINGS is fail', () => {
    const { code, output } = list([high])
    expect(code).toBe(1)
    expect(output).toContain('::error file=a.ts,line=3,title=CodeQL (high)::js/high: High\n')
  })

  it('passes with a high finding as a warning when SECURITY_FINDINGS is warn', () => {
    const { code, output } = list([high], 'warn')
    expect(code).toBe(0)
    expect(output).toContain('::warning file=a.ts,line=3,title=CodeQL (high)::js/high: High\n')
  })

  it('warns on each finding of a lower grade, and passes', () => {
    const { code, output } = list([medium, low])
    expect(code).toBe(0)
    expect(output).toContain(
      '::warning file=b.ts,line=4,title=CodeQL (medium)::js/medium: Medium\n',
    )
    expect(output).toContain('::warning file=c.ts,line=5,title=CodeQL (low)::js/low: Low\n')
  })

  it('grades zizmor’s findings by its own severity', () => {
    const zizmor: Finding = {
      rule: 'artipacked',
      path: 'w.yml',
      line: 9,
      message: 'M',
      zizmor: 'Medium',
    }
    const { code, output } = list([zizmor, { ...zizmor, zizmor: 'High' }])
    expect(code).toBe(1)
    expect(output).toContain('::error file=w.yml,line=9,title=CodeQL (high)::artipacked: M\n')
    expect(output).toContain('::warning file=w.yml,line=9,title=CodeQL (medium)::artipacked: M\n')
  })

  it('annotates the high and critical findings before the lower ones', () => {
    const critical: Finding = { ...high, rule: 'js/critical', score: '9.8' }
    const { output } = list([medium, critical, high])
    const at = (rule: string): number => output.indexOf(`::${rule}:`)
    expect(output).toContain('title=CodeQL (critical)::js/critical')
    expect(at('js/medium')).toBeGreaterThan(at('js/critical'))
    expect(at('js/medium')).toBeGreaterThan(at('js/high'))
  })

  it('keeps a lower finding’s message to one line, escaped as a workflow command needs', () => {
    const { output } = list([{ ...low, path: 'c,d.ts', message: '50% done\nsecond line' }])
    expect(output).toContain(
      '::warning file=c%2Cd.ts,line=5,title=CodeQL (low)::js/low: 50%25 done\n',
    )
    expect(output).not.toContain('second line')
  })

  it('lists the lower findings in the summary apart from the high and critical ones', () => {
    const { summary } = list([high, medium])
    const lower = summary.indexOf('lower grade')
    expect(summary).toContain('### CodeQL: 1 high or critical finding(s)')
    expect(lower).toBeGreaterThan(summary.indexOf('| High |'))
    expect(summary.indexOf('| Medium |')).toBeGreaterThan(lower)
  })

  it('shows each place, rule and message in the summary as it is, in a cell of its own', () => {
    // A pull request controls the paths and what a message quotes, and a
    // rule's id comes from the tool's SARIF.
    const finding: Finding = {
      rule: 'js/<b>rule</b>_*x*',
      path: 'src/a|b `c` **d**.ts',
      line: 3,
      message:
        'See [the docs](https://example.com/look-here), **bold**, ~~struck~~, <sub>tiny</sub>, `code`, a | pipe, &amp; and a \\ backslash',
      score: '7.5',
    }
    const { summary } = list([finding])
    const row = summary.split('\n').find((line) => line.startsWith('| high '))
    expect(readRow(row ?? '')).toEqual({
      cells: ['high', 'src/a|b `c` **d**.ts:3', 'js/<b>rule</b>_*x*', finding.message],
      bare: [],
    })
  })

  it('passes, and says so, with no findings', () => {
    const { code, summary } = list([])
    expect(code).toBe(0)
    expect(summary).toContain('### CodeQL: 0 high or critical finding(s)')
  })
})
