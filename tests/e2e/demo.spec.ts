import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, type Page, test } from '@playwright/test'
import type { Inspection } from '../../packages/core/src/types.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// demo.html, opened as the README says: built, then opened as a file. The
// Pages workflow serves it with the files at the same relative paths.

/** The demo in this checkout, as a file:// address. */
const demo = pathToFileURL(join(process.cwd(), 'demo.html')).href

interface Global {
  KntntEngagementMetrics: { measurer: { isRunning: boolean; inspect(): Inspection } }
}

/** What the overlay shows in inspect mode: its zone band, and the HUD's rows and reports. */
const overlay = (page: Page) =>
  page.evaluate((key) => {
    const root = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)]?.[0]
    return {
      zone: root?.querySelectorAll('.zone').length ?? 0,
      rows: [...(root?.querySelectorAll('dt') ?? [])].map((term) => term.textContent),
      reports: [...(root?.querySelectorAll('li') ?? [])].map((item) => item.textContent),
    }
  }, shadowRoots)

test('the demo loads without errors and shows the overlay in inspect mode', async ({ page }) => {
  const problems: string[] = []
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`))
  // The demo of a library that sends nothing itself loads nothing from other sites.
  const elsewhere: string[] = []
  await page.route(/^https?:/, (route) => {
    elsewhere.push(route.request().url())
    return route.abort()
  })
  await recordShadowRoots(page)
  await page.clock.install()
  await page.goto(demo)
  await page.clock.runFor(15_000)

  const state = await page.evaluate(() => {
    const { measurer } = (window as unknown as Global).KntntEngagementMetrics
    const { text, metrics } = measurer.inspect()
    return { running: measurer.isRunning, text: text.length, metrics }
  })
  expect(state.running).toBe(true)
  expect(state.text).toBeGreaterThan(20)
  expect(state.metrics.readingTime).toBeGreaterThan(10)
  const shown = await overlay(page)
  expect(shown.zone).toBe(1)
  expect(shown.rows).toContain('Reading time')
  expect(shown.reports).toContain('Reading time 10 s')
  expect(elsewhere).toEqual([])
  expect(problems).toEqual([])
})
