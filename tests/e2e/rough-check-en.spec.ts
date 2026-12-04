import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// The rough check's English pages (#31, ADR-0014), in rough-check/en/,
// opened as files as the Swedish ones are. They use the core's default rate,
// which is the README's rate for English.

/** A page in rough-check/en/ of this checkout, as a file:// address. */
const at = (name: string) => pathToFileURL(join(process.cwd(), 'rough-check', 'en', name)).href

/** Each article, with its letters, headings included, that the instructions' reading times come from. */
const articles = [
  { page: 'desktop-short.html', letters: 2221 },
  { page: 'desktop-medium.html', letters: 4106 },
  { page: 'desktop-long.html', letters: 7519 },
  { page: 'phone-short.html', letters: 1741 },
  { page: 'phone-medium.html', letters: 4414 },
  { page: 'phone-long.html', letters: 6928 },
]

interface Global {
  KntntEngagementMetrics: { measurer: { isRunning: boolean; inspect(): Inspection } }
}

test('the English instructions link to every article', () => {
  const index = readFileSync(join(process.cwd(), 'rough-check', 'en', 'index.html'), 'utf8')
  const linked = [...index.matchAll(/href="([a-z-]+\.html)"/g)].map((match) => match[1])
  expect(linked).toEqual(articles.map(({ page }) => page))
})

test('the English instructions link to every article with the ruler too', () => {
  const index = readFileSync(join(process.cwd(), 'rough-check', 'en', 'index.html'), 'utf8')
  const linked = [...index.matchAll(/href="([a-z-]+\.html)\?ruler"/g)].map((match) => match[1])
  expect(linked).toEqual(articles.map(({ page }) => page))
})

test('the Swedish and the English instructions link to each other', () => {
  const read = (...path: string[]) =>
    readFileSync(join(process.cwd(), 'rough-check', ...path), 'utf8')
  expect(read('index.html')).toContain('href="en/"')
  expect(read('en', 'index.html')).toContain('href="../"')
})

for (const { page: name, letters } of articles) {
  test(`${name} measures at 1100 letters a minute with only the check button in view`, async ({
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
    expect(inspection.config.readingSpeed).toBe(1100)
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

test('the scroll log and the ruler speak English on the English pages', async ({ page }) => {
  await page.goto(`${at('phone-medium.html')}?ruler`)
  await expect(page.getByRole('button', { name: 'Copy the scroll log' })).toBeVisible()
  await expect(page.locator('.ruler-handle')).toHaveText(['Starts 10 %', 'Ends 80 %'])
})
