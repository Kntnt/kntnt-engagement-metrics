import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import type { Config, Inspection } from '../../packages/core/src/types.js'
import { ga4Events, stubGa4 } from './ga4.js'
import { open, scrollTo, setVisibility, viewport } from './helpers.js'

// The user documentation against the specification: the README's tables
// match docs/api-contracts.md, and every snippet in the READMEs runs as
// written on a test page (#32).

/** A file of this checkout, as text. */
const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')

const readme = read('README.md')
const contracts = read('docs/api-contracts.md')

/** The cells of a Markdown table row. */
const cells = (line: string) =>
  line
    .slice(1, line.lastIndexOf('|'))
    .split('|')
    .map((cell) => cell.trim())

/** The rows of the first Markdown table with this column, each keyed by its header. */
function table(markdown: string, column: string): Record<string, string>[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => line.startsWith('|') && cells(line).includes(column))
  if (start < 0) throw new Error(`No table has the column "${column}"`)
  const header = cells(lines[start] ?? '')
  const rows: Record<string, string>[] = []
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break
    const values = cells(line)
    rows.push(Object.fromEntries(header.map((name, index) => [name, values[index] ?? ''])))
  }
  return rows
}

/** The sections of a Markdown file under its `## ` headings, by heading. */
function sections(markdown: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const part of markdown.split(/^## /m).slice(1)) {
    const end = part.indexOf('\n')
    found.set(part.slice(0, end).trim(), part.slice(end + 1))
  }
  return found
}

/** Every `code span` in a Markdown text. */
const spans = (markdown: string) =>
  [...markdown.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/`([^`\n]+)`/g)].map(
    ([, span]) => span ?? '',
  )

/** A fenced code block, with the heading it is under. */
interface Block {
  readonly file: string
  readonly heading: string
  readonly language: string
  readonly code: string
}

/** The fenced code blocks of a Markdown file. */
function blocks(file: string): Block[] {
  const found: Block[] = []
  let heading = ''
  for (const [, title, language, code] of read(file).matchAll(
    /^#{1,6} (.*)$|^```(\w*)\n([\s\S]*?)^```$/gm,
  )) {
    if (title) heading = title
    else found.push({ file, heading, language: language ?? '', code: code ?? '' })
  }
  return found
}

const readmes = [
  'README.md',
  'packages/core/README.md',
  'packages/matomo/README.md',
  'packages/gtag/README.md',
  'packages/overlay/README.md',
]
const snippets = readmes.flatMap(blocks)

/** The settings, metrics and API of 1.x, which 2.0.0 renamed or removed. */
const oldNames = [
  'selector',
  'tickInterval',
  'observerThresholds',
  'scrollSpeedThreshold',
  'scrollCooldown',
  'scanningRatio',
  'scanningDepth',
  'contentTime',
  'contentLength',
  'contentDepth',
  'readingLength',
  'addListener',
  'getElements',
  'setReadingSpeed',
  'engagement_reading',
  'engagement_scanning',
]

/** The names of 1.x that a Markdown text uses, in code spans or as words in its code blocks. */
const stale = (markdown: string) => {
  const code = [...markdown.matchAll(/^```\w*\n([\s\S]*?)^```$/gm)].map(([, block]) => block)
  return oldNames.filter(
    (name) =>
      spans(markdown).some((span) => span.includes(name)) ||
      code.some((block) => new RegExp(`\\b${name}\\b`).test(block ?? '')),
  )
}

test.describe('the README against docs/api-contracts.md', () => {
  test('its settings are the contracts’ settings, with the same attributes and defaults', () => {
    const settings = (markdown: string, name: string) =>
      table(markdown, 'Data attribute')
        .map((row) => [row[name], row['Data attribute'], row.Default].join(' '))
        .sort()
    expect(settings(readme, 'Setting')).toEqual(settings(contracts, 'Field'))
  })

  test('its DOM events are the contracts’ DOM events', () => {
    const types = (markdown: string) =>
      [...new Set(markdown.match(/kntnt-engagement-metrics:[a-z]+/g))].sort()
    expect(types(readme)).toEqual(types(contracts))
  })

  test('it names every field of the metrics and the reports', () => {
    const types = ['Metrics', 'MilestoneReport', 'SummaryReport']
    const fields = types.flatMap((type) => {
      const body = contracts.match(new RegExp(`interface ${type} \\{([\\s\\S]*?)\\n\\}`))?.[1]
      if (!body) throw new Error(`docs/api-contracts.md has no interface ${type}`)
      return [...body.matchAll(/readonly (\w+)/g), ...body.matchAll(/'(\w+)'/g)].map(
        ([, name]) => name,
      )
    })
    expect(fields.length).toBeGreaterThan(8)
    const named = new Set(spans(readme))
    expect(fields.filter((field) => !named.has(field ?? ''))).toEqual([])
  })

  test('every Matomo and GA4 name follows ADR-0010, and the defaults are all named', () => {
    // GA4's parameters, from docs/api-contracts.md, *GA4 add-on*.
    const parameters = ['read_seconds', 'reading_time', 'reading_ratio', 'scroll_depth']
    expect(parameters.filter((name) => !contracts.includes(`\`${name}\``))).toEqual([])
    expect(parameters.filter((name) => !spans(readme).includes(name))).toEqual([])
    const names = spans(readme).filter(
      (span) => /^(read|scroll)[ _]/.test(span) && !parameters.includes(span),
    )
    const valid = /^(read|scroll) (\d+)(s|%)$|^(read|scroll)_(\d+)(s|pct)$|^read( |_)time$/
    expect(names.filter((name) => !valid.test(name))).toEqual([])
    const defaults = Object.fromEntries(
      table(contracts, 'Data attribute').map((row) => [row.Field, row.Default]),
    )
    const milestones = (field: string) =>
      (defaults[`\`${field}\``]?.match(/\d+/g) ?? []).map(Number)
    const expected = [
      ...milestones('readingTimeMilestones').flatMap((n) => [`read ${n}s`, `read_${n}s`]),
      ...milestones('readingRatioMilestones').flatMap((n) => [`read ${n}%`, `read_${n}pct`]),
      ...milestones('scrollDepthMilestones').flatMap((n) => [`scroll ${n}%`, `scroll_${n}pct`]),
      'read time',
      'read_time',
    ]
    expect(expected.length).toBe(28)
    expect(expected.filter((name) => !names.includes(name))).toEqual([])
  })

  test('the names of 1.x appear only in the migration guide', () => {
    const guide = [...sections(readme)].find(([heading]) => heading.includes('1.x'))
    expect(guide, 'a section on 1.x').toBeDefined()
    const [heading = '', text = ''] = guide ?? []
    expect(oldNames.filter((name) => !spans(text).some((span) => span.includes(name)))).toEqual([])
    expect(stale(readme.replace(`## ${heading}\n${text}`, ''))).toEqual([])
    for (const file of readmes.slice(1)) expect(stale(read(file)), file).toEqual([])
  })
})

/** The script-tag files, by name, and where the build puts them. */
const files: Record<string, string> = {
  'kntnt-engagement-metrics.min.js': 'packages/core/dist',
  'kntnt-engagement-metrics-matomo.min.js': 'packages/matomo/dist',
  'kntnt-engagement-metrics-gtag.min.js': 'packages/gtag/dist',
  'kntnt-engagement-metrics-overlay.min.js': 'packages/overlay/dist',
}

/** The packages' ESM builds, for an import map in place of a bundler. */
const modules: Record<string, string> = {
  '@kntnt/engagement-metrics': '/esm/core/index.js',
  '@kntnt/engagement-metrics-matomo': '/esm/matomo/index.js',
  '@kntnt/engagement-metrics-gtag': '/esm/gtag/index.js',
  '@kntnt/engagement-metrics-overlay': '/esm/overlay/index.js',
}

/** The test article without its own tag for the core, with `html` at the end of its head. */
const article = (html: string) =>
  read('tests/e2e/fixtures/article.html')
    .replace(/<script src="\/kntnt-engagement-metrics\.min\.js"[^>]*><\/script>/, '')
    .replace('</head>', `${html}\n</head>`)

/** The core's script tag as a site writes it, with no settings. */
const coreTag = '<script src="/js/kntnt-engagement-metrics.min.js" defer></script>'

/**
 * A snippet as the page that runs it: HTML as it is, with the core's tag
 * unless it has one; an import as a module, with an import map in place of
 * a bundler; other JavaScript as a script once the core has loaded.
 */
function snippetPage(block: Block): string {
  if (block.language === 'html') {
    // Lines that only listen for the reports go on a page that has the core.
    const core = /kntnt-engagement-metrics\.min\.js/.test(block.code)
    return article(core ? block.code : `${coreTag}\n${block.code}`)
  }
  if (/^import /m.test(block.code)) {
    const map = JSON.stringify({ imports: modules })
    return article(
      `<script type="importmap">${map}</script>\n<script type="module">\n${block.code}</script>`,
    )
  }
  return article(
    `${coreTag}\n` +
      `<script>\ndocument.addEventListener('DOMContentLoaded', () => {\n${block.code}})\n</script>`,
  )
}

interface Recorded {
  /** The core's DOM events, as `type metric value`. */
  events: string[]
  matomoCommands: unknown[][]
  plausibleCalls: unknown[][]
  /** Matomo Tag Manager's data layer. */
  _mtm?: unknown[]
}

/**
 * Stubs the analytics tools the snippets may send to, all ready, and
 * records the core's DOM events, before the page's scripts run.
 */
async function stubTools(page: Page): Promise<void> {
  await stubGa4(page, 'gtag')
  await page.addInitScript(() => {
    const page = window as unknown as Recorded & Record<string, unknown>
    page.matomoCommands = []
    page._paq = { push: (...pushed: unknown[][]) => page.matomoCommands.push(...pushed) }
    page.Matomo = { initialized: true, getAsyncTrackers: () => [{}] }
    page.plausibleCalls = []
    page.plausible = (...call: unknown[]) => page.plausibleCalls.push(call)
    page.events = []
    for (const type of ['milestone', 'summary']) {
      document.addEventListener(`kntnt-engagement-metrics:${type}`, (event) => {
        const report = (event as CustomEvent).detail
        page.events.push(`${type} ${report.metric ?? ''} ${report.value ?? ''}`.trim())
      })
    }
  })
}

/** Serves the snippet's page, the script-tag files from any path, and the ESM builds. */
async function serve(page: Page, block: Block): Promise<void> {
  await page.route('**/snippet.html', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: snippetPage(block) }),
  )
  await page.route(
    (url) => basename(url.pathname) in files,
    (route) => {
      const name = basename(new URL(route.request().url()).pathname)
      return route.fulfill({ path: join(process.cwd(), files[name] ?? '', name) })
    },
  )
  await page.route('**/esm/*/index.js', (route) => {
    const name = new URL(route.request().url()).pathname.split('/')[2]
    return route.fulfill({ path: join(process.cwd(), `packages/${name}/dist/index.js`) })
  })
}

/** What the page recorded. */
const recorded = (page: Page) =>
  page.evaluate(() => {
    const { events, matomoCommands, plausibleCalls, _mtm } = window as unknown as Recorded
    return { events, matomoCommands, plausibleCalls, mtm: _mtm ?? [] }
  })

/**
 * Each data- attribute on the core's script tag, next to the setting the
 * measurer has for it, both as text. A misspelt attribute is ignored by
 * the core, so it shows here as a difference.
 */
const attributes = (page: Page) =>
  page.evaluate(() => {
    const tag = document.querySelector<HTMLScriptElement>(
      'script[src$="/kntnt-engagement-metrics.min.js"], script[src="kntnt-engagement-metrics.min.js"]',
    )
    const global = window as unknown as {
      KntntEngagementMetrics?: { measurer: { inspect(): Inspection } }
    }
    const config = global.KntntEngagementMetrics?.measurer.inspect().config
    return Object.entries(tag?.dataset ?? {})
      .filter(([key]) => key !== 'start')
      .map(([key, value]) => {
        const actual: unknown = config?.[key as keyof Config]
        // A boolean attribute is true when empty (docs/api-contracts.md).
        const given = typeof actual === 'boolean' ? String(value === '' || value === 'true') : value
        const has = Array.isArray(actual) ? actual.join(' ') : String(actual)
        return { key, given, has }
      })
  })

/** The snippets to run: HTML and JavaScript, except those that load from a CDN. */
const runnable = snippets.filter(
  (block) => ['html', 'js'].includes(block.language) && !block.code.includes('integrity='),
)

test.describe('the snippets in the READMEs run as written', () => {
  test('there are snippets to run', () => {
    expect(runnable.filter(({ file }) => file === 'README.md').length).toBeGreaterThan(3)
  })

  for (const [index, block] of runnable.entries()) {
    test(`${block.file} #${index + 1}, under "${block.heading}"`, async ({ page }) => {
      const problems: string[] = []
      page.on('console', (message) => {
        if (['warning', 'error'].includes(message.type())) problems.push(message.text())
      })
      page.on('pageerror', (error) => problems.push(error.message))
      await stubTools(page)
      await serve(page, block)
      await open(page, 'snippet', { visibility: 'visible' })
      // A reader: the first screen, then the middle, then hides the page.
      await page.clock.runFor(12_000)
      await scrollTo(page, (await viewport(page)).maxScroll / 2)
      await page.clock.runFor(12_000)
      await setVisibility(page, 'hidden')

      const { events } = await recorded(page)
      expect(events).toContain('milestone readingTime 10')
      expect(events.some((event) => event.startsWith('summary'))).toBe(true)
      await expectPassedOn(page, block)
      for (const { key, given, has } of await attributes(page)) {
        expect(has, `data- attribute for ${key}`).toEqual(given)
      }
      expect(problems).toEqual([])
    })
  }
})

/** Checks that each tool or package the snippet names got the first milestone, `read 10s`. */
async function expectPassedOn(page: Page, block: Block): Promise<void> {
  const { matomoCommands, plausibleCalls, mtm } = await recorded(page)
  if (/_mtm/.test(block.code)) {
    const milestone = { event: 'kntnt-reading-milestone', kntntReadingAction: 'read 10s' }
    expect(mtm).toContainEqual(milestone)
  } else if (/matomo/.test(block.code)) {
    const title = await page.title()
    expect(matomoCommands).toContainEqual(['trackEvent', 'Reading', 'read 10s', title])
  }
  if (/gtag/.test(block.code)) {
    expect((await ga4Events(page)).map(({ name }) => name)).toContain('read_10s')
  }
  if (/plausible/.test(block.code)) {
    expect(plausibleCalls.map(([name]) => name)).toContain('read 10s')
  }
  if (/overlay/.test(block.code)) {
    expect(await page.locator('kntnt-engagement-metrics-overlay').count()).toBe(1)
  }
}

test.describe('the CDN snippets', () => {
  const cdn = snippets.filter((block) => block.code.includes('integrity='))
  const tags = cdn.flatMap((block) =>
    [...block.code.matchAll(/<script\b([^>]*)>/g)].map(([, attributes]) =>
      Object.fromEntries(
        [...(attributes ?? '').matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [
          name,
          value ?? '',
        ]),
      ),
    ),
  )

  test('load an exact version of a built file from unpkg and jsDelivr, with SRI', () => {
    expect(tags.length).toBeGreaterThan(0)
    const hosts = new Set<string>()
    const versions = new Set<string>()
    for (const tag of tags) {
      const match = tag.src?.match(
        /^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net\/npm)\/@kntnt\/engagement-metrics(-[a-z]+)?@(\d+\.\d+\.\d+)\/dist\/([a-z-]+\.min\.js)$/,
      )
      expect(match, tag.src).toBeTruthy()
      const [, host, addOn, version, file] = match ?? []
      hosts.add(host ?? '')
      versions.add(version ?? '')
      const directory = `packages/${addOn ? addOn.slice(1) : 'core'}/dist`
      expect(files[file ?? ''], `${file} is a script-tag file`).toBe(directory)
      expect(existsSync(join(process.cwd(), directory, file ?? '')), `${file} is built`).toBe(true)
      expect(tag.integrity).toMatch(/^sha384-/)
      expect(tag.crossorigin).toBe('anonymous')
    }
    expect([...hosts].sort()).toEqual(['cdn.jsdelivr.net/npm', 'unpkg.com'])
    expect(versions.size).toBe(1)
  })
})
