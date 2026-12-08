import { expect, type Page, test } from '@playwright/test'
import {
  countMeasurements,
  inspect,
  item,
  letters,
  measurements,
  open,
  openCase,
} from './helpers.js'

// Changes in size measure the geometry again, at most once every 200 ms
// (docs/algorithm.md, *Geometry*). An element whose size animates reports a
// change every frame, and each measurement reads the layout of all the text.

/** The page's own time, which the core reads, in ms. */
const now = (page: Page) => page.evaluate(() => performance.now())

test('a page where nothing changes is not measured again after load', async ({ page }) => {
  // The size observer's first report holds every element it watches, though
  // no size has changed. In Chromium 159 it came after the measurements at
  // load, and measured all the text once more 200 ms later (#58).
  await open(page, 'article')
  await countMeasurements(page)
  await page.waitForTimeout(1000)
  expect(await measurements(page)).toBe(0)
})

test('a paragraph whose height animates for ever is measured at most once every 200 ms', async ({
  page,
}) => {
  await open(page, 'article')
  await page.addStyleTag({
    content: `
      @keyframes grow { from { min-height: 2em } to { min-height: 6em } }
      article p:first-of-type { animation: grow 1s infinite alternate }
    `,
  })
  await countMeasurements(page)
  const start = await now(page)
  await page.waitForTimeout(2000)
  const counted = await measurements(page)
  const elapsed = (await now(page)) - start
  // It goes on measuring, so that the text after the paragraph is where the
  // page shows it, though up to 200 ms late.
  expect(counted).toBeGreaterThan(0)
  expect(counted).toBeLessThanOrEqual(Math.ceil(elapsed / 200) + 1)
})

test('a fold that animates open with max-height counts all its letters soon after it stops', async ({
  page,
}) => {
  await openCase(page, 'clipped', 'max-height')
  const all = await letters(page, '#clipped')
  expect(item(await inspect(page), 'clipped')?.letters).toBe(0)
  await countMeasurements(page)
  // The fold opens to its content's height over 300 ms, so that its height
  // changes in every frame of the transition.
  const duration = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const fold = document.querySelector('.fold') as HTMLElement
        const start = performance.now()
        fold.addEventListener('transitionend', () => resolve(performance.now() - start), {
          once: true,
        })
        fold.style.transition = 'max-height 300ms linear'
        fold.style.maxHeight = `${fold.scrollHeight}px`
      }),
  )
  // Its last change in size is measured within 200 ms, which the poll
  // gives room for on a slow machine.
  await expect
    .poll(async () => item(await inspect(page), 'clipped')?.letters, {
      intervals: [25],
      timeout: 1000,
    })
    .toBe(all)
  expect(await measurements(page)).toBeLessThanOrEqual(Math.ceil(duration / 200) + 2)
})
