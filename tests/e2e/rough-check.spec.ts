import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// The rough check's pages (#31, ADR-0014), opened as files as the demo is.
// The Pages workflow serves them with the files at the same relative paths.

/** A page in rough-check/ of this checkout, as a file:// address. */
const at = (name: string) => pathToFileURL(join(process.cwd(), 'rough-check', name)).href

/** Each article, with its letters, headings included, that the instructions' reading times come from. */
const articles = [
  { page: 'dator-kort.html', letters: 2499 },
  { page: 'dator-mellan.html', letters: 3877 },
  { page: 'dator-lang.html', letters: 8824 },
  { page: 'mobil-kort.html', letters: 1943 },
  { page: 'mobil-mellan.html', letters: 5079 },
  { page: 'mobil-lang.html', letters: 7643 },
]

interface Global {
  KntntEngagementMetrics: { measurer: { isRunning: boolean; inspect(): Inspection } }
}

test('the instructions link to every article', () => {
  const index = readFileSync(join(process.cwd(), 'rough-check', 'index.html'), 'utf8')
  const linked = [...index.matchAll(/href="([a-z-]+\.html)"/g)].map((match) => match[1])
  expect(linked).toEqual(articles.map(({ page }) => page))
})

for (const { page: name, letters } of articles) {
  test(`${name} measures at 1000 letters a minute with only the check button in view`, async ({
    page,
  }) => {
    const problems: string[] = []
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) problems.push(message.text())
    })
    page.on('pageerror', (error) => problems.push(error.message))
    // Like the demo, the pages load nothing from other sites.
    const elsewhere: string[] = []
    await page.route(/^https?:/, (route) => {
      elsewhere.push(route.request().url())
      return route.abort()
    })
    await recordShadowRoots(page)
    await page.goto(at(name))

    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Global).KntntEngagementMetrics?.measurer.isRunning,
        ),
      )
      .toBe(true)
    const inspection = await page.evaluate(() =>
      (window as unknown as Global).KntntEngagementMetrics.measurer.inspect(),
    )
    expect(inspection.config.readingSpeed).toBe(1000)
    expect(inspection.letters.total).toBe(letters)
    const shown = await page.evaluate((key) => {
      const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
      return [...(root?.querySelectorAll('*') ?? [])]
        .filter((node) => node.checkVisibility() && node.children.length === 0)
        .map((node) => node.textContent)
    }, shadowRoots)
    expect(shown).toEqual(['Start'])
    expect(elsewhere).toEqual([])
    expect(problems).toEqual([])
  })
}
