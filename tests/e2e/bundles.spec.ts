import { expect, test } from '@playwright/test'

interface TestWindow extends Window {
  KntntEngagementMetrics?: Record<string, unknown>
  __globalsBefore: string[]
  __globalsAfter: string[]
}

test.describe('Script-tag bundles', () => {
  test('all four load next to hostile neighbours without touching them', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/bundles')

    expect(errors).toEqual([])

    const namespace = await page.evaluate(() =>
      Object.keys((window as unknown as TestWindow).KntntEngagementMetrics ?? {}),
    )
    expect(namespace).toEqual(
      expect.arrayContaining(['createMeasurer', 'start', 'version', 'measurer', 'matomo', 'gtag']),
    )

    // The page's own $, C and X keep their values (X is a global let, so read it by name)
    expect(await page.evaluate('[$(), C, X]')).toEqual(['page $', 'x', 1])

    // The only global the bundles add is KntntEngagementMetrics; $ and C are the page's own
    const added = await page.evaluate(() => {
      const w = window as unknown as TestWindow
      const before = new Set(w.__globalsBefore)
      return w.__globalsAfter.filter((name) => !before.has(name)).sort()
    })
    expect(added).toEqual(['$', 'C', 'KntntEngagementMetrics'])
  })

  test('loading every bundle a second time fails nowhere', async ({ page }) => {
    // A top-level let, const or class is invisible to the globals check above,
    // but a second load of the same bundle redeclares it and throws
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/bundles-twice')

    expect(errors).toEqual([])
  })
})
