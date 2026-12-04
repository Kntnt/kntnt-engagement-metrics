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

test('the scroll log records scrolling and the clicks on the overlay, and copies them', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(at('mobil-mellan.html'))
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector('kntnt-engagement-metrics-overlay') !== null),
    )
    .toBe(true)
  // The start button sits in the bottom right corner, inside a closed shadow root.
  const size = page.viewportSize() ?? { width: 0, height: 0 }
  await page.mouse.click(size.width - 40, size.height - 24)
  await page.mouse.wheel(0, 300)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  // The box for copying by hand shows only if the clipboard refuses.
  await expect(page.locator('footer.site textarea')).toBeHidden()
  await page.getByRole('button', { name: 'Kopiera scrolloggen' }).click()
  const log = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  expect(log.page).toBe('mobil-mellan.html')
  expect(log.clicks).toHaveLength(1)
  expect(log.scroll.length).toBeGreaterThan(0)
})

test('the instructions link to every article with the ruler too', () => {
  const index = readFileSync(join(process.cwd(), 'rough-check', 'index.html'), 'utf8')
  const linked = [...index.matchAll(/href="([a-z-]+\.html)\?ruler"/g)].map((match) => match[1])
  expect(linked).toEqual(articles.map(({ page }) => page))
})

test('the ruler appears only with ?ruler, and its lines are dragged to shares of the window', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(at('dator-kort.html'))
  await expect(page.locator('.ruler')).toHaveCount(0)

  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(`${at('dator-kort.html')}?ruler`)
  const handles = page.locator('.ruler-handle')
  await expect(handles).toHaveText(['Börjar 10 %', 'Slutar 80 %'])

  // Drag each handle by its middle to a new height.
  const drag = async (index: number, y: number) => {
    const box = await handles.nth(index).boundingBox()
    if (!box) throw new Error('No handle')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, y, { steps: 5 })
    await page.mouse.up()
  }
  await drag(0, 160)
  await drag(1, 440)
  await expect(handles).toHaveText(['Börjar 20 %', 'Slutar 55 %'])

  await page.getByRole('button', { name: 'Kopiera', exact: true }).click()
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  expect(copied).toEqual({ page: 'dator-kort.html', window: [1000, 800], top: 0.2, bottom: 0.55 })
})
