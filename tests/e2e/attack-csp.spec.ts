import { expect, type Page, test } from '@playwright/test'
import { expectAllWorking, openAttacked } from './attack.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// A strict Content Security Policy with Trusted Types enforced: the library
// must not force a site to loosen its CSP (docs/security.md, *Severity*,
// medium; *Overlay*, the overlay to the page's CSP). All four script-tag
// files run on strict.html, which keeps the policy itself, and do all they
// do, with no securitypolicyviolation event and no error.

/** `default-src 'self'` without 'unsafe-inline', and Trusted Types for every script sink. */
const policy = "default-src 'self'; require-trusted-types-for 'script'"

/** The key on window of the violations the page has seen. */
const violationsKey = 'kntnt-engagement-metrics e2e csp violations'

/**
 * Records every securitypolicyviolation event in the page, from before its
 * scripts run, in `window[Symbol.for(violationsKey)]`. The event is composed,
 * so one in the overlay's shadow root reaches the document too.
 */
async function recordViolations(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const violations: string[] = []
    Object.defineProperty(window, Symbol.for(key), { value: violations })
    document.addEventListener(
      'securitypolicyviolation',
      (event) =>
        violations.push(
          `${event.effectiveDirective} blocked ${event.blockedURI} in ${event.sourceFile}: ${event.sample}`,
        ),
      { capture: true },
    )
  }, violationsKey)
}

/** The violations recorded so far. */
const violations = (page: Page) =>
  page.evaluate(
    (key) => (window as unknown as Record<symbol, string[]>)[Symbol.for(key)],
    violationsKey,
  )

/** Clicks the button of the overlay's closed shadow root whose text is `text`. */
const click = (page: Page, text: string) =>
  page.evaluate(
    ([key, text]: [string, string]) => {
      const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
      const button = [...(root?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === text,
      )
      button?.click()
      return !!button
    },
    [shadowRoots, text] as [string, string],
  )

/**
 * Checks that the policy is in force, so that a page without violations
 * means something: a string assigned to innerHTML breaks Trusted Types.
 */
async function expectPolicyInForce(page: Page): Promise<void> {
  const threw = await page.evaluate(() => {
    try {
      document.createElement('div').innerHTML = '<b>markup</b>'
      return false
    } catch {
      return true
    }
  })
  expect(threw).toBe(true)
  await expect
    .poll(() => violations(page))
    .toEqual([expect.stringContaining('require-trusted-types-for')])
}

test('strict CSP with Trusted Types: the overlay in inspect mode, and the rest', async ({
  page,
}) => {
  await recordViolations(page)
  const trouble = await openAttacked(page, {
    fixture: 'strict',
    headers: { 'Content-Security-Policy': policy },
  })
  await expectAllWorking(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2))
  // The overlay redraws its layer and its HUD every 250 ms while open.
  await page.clock.runFor(5_000)
  await page.keyboard.press('Control+Shift+KeyD')
  await page.keyboard.press('Control+Shift+KeyD')
  await page.clock.runFor(1_000)

  expect(await violations(page)).toEqual([])
  expect(trouble).toEqual({ errors: [], warnings: [] })
  await expectPolicyInForce(page)
})

test('strict CSP with Trusted Types: the overlay in check mode', async ({ page }) => {
  await recordViolations(page)
  await recordShadowRoots(page)
  const trouble = await openAttacked(page, {
    fixture: 'strict',
    headers: { 'Content-Security-Policy': policy },
    attributes: { overlay: { 'data-mode': 'check' } },
  })
  await expectAllWorking(page)
  expect(await click(page, 'Start')).toBe(true)
  await page.clock.runFor(5_000)
  expect(await click(page, 'Stop')).toBe(true)
  // Without the clipboard's permission, the JSON is shown to copy by hand.
  expect(await click(page, 'Copy JSON')).toBe(true)
  await page.clock.runFor(1_000)

  expect(await violations(page)).toEqual([])
  expect(trouble).toEqual({ errors: [], warnings: [] })
  await expectPolicyInForce(page)
})
