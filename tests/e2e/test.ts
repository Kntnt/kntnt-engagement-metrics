import { test as base, expect } from '@playwright/test'

export * from '@playwright/test'

/**
 * The warning that each file's guard gives when it catches an error that
 * the library did not foresee, such as "Kntnt Engagement Metrics Matomo
 * add-on: unexpected error:".
 */
const unexpected = /^Kntnt Engagement Metrics[\w -]*: unexpected error/

/** The options of the fixture below. */
interface Guarded {
  /**
   * Whether a test expects a guard to catch an error, as one that breaks a
   * browser function on purpose does. Otherwise the test fails if one does.
   */
  unexpectedErrors: 'fail' | 'expected'
  /** Fails the test if a guard caught an error in any of its pages. */
  guarded: undefined
}

/**
 * Playwright's test, which fails when a guard caught an error in any page
 * of the test. A guard keeps such an error from the page and only warns of
 * it, so that a test would otherwise pass over a fault of the library's own.
 */
export const test = base.extend<Guarded>({
  unexpectedErrors: ['fail', { option: true }],
  guarded: [
    async ({ context, unexpectedErrors }, use) => {
      const caught: string[] = []
      context.on('console', (message) => {
        if (unexpected.test(message.text())) caught.push(message.text())
      })
      await use(undefined)
      if (unexpectedErrors === 'fail') {
        expect(caught, 'errors that a guard caught in the page').toEqual([])
      }
    },
    { auto: true },
  ],
})
