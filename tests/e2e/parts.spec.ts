import { expect, type Page, test } from '@playwright/test'
import { inspect, open, type PageInspection } from './helpers.js'

// A text element counts and credits only the letters of its rendered parts
// (ADR-0016). faq.html fits in the window, so its zone is the whole window
// and all its rendered text is credited within the first minute.

/** faq.html's own script, as a site's would be. */
interface Fixture {
  answer(id: string, open: boolean): void
  KntntEngagementMetrics: { measurer: { rescan(): void } }
}

const minutes = (n: number) => n * 60_000

/** Letters as the library counts them in plain English text. */
const count = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** The text element with `id` in an inspection. */
const item = (inspection: PageInspection, id: string) =>
  inspection.text.find((text) => text.id === id)

/** All the letters of an element, rendered or not, from the page's own text. */
const all = async (page: Page, id: string) =>
  count((await page.locator(`#${id}`).textContent()) ?? '')

/** Opens or closes an FAQ item's answer, as the page's own script does. */
const answer = (page: Page, id: string, open: boolean) =>
  page.evaluate(([id, open]) => (window as unknown as Fixture).answer(id, open), [
    id,
    open,
  ] as const)

/** Waits until the size observer has seen the item at `letters` rendered letters. */
const rendered = async (page: Page, id: string, letters: number) =>
  expect.poll(async () => item(await inspect(page), id)?.letters).toBe(letters)

/** The FAQ items, each with its question and how its answer is hidden. */
const hidden = [
  { id: 'none', question: 'How long is the crossing?', how: 'display: none' },
  { id: 'hidden', question: 'Can I bring my dog?', how: 'the hidden attribute' },
  {
    id: 'details',
    question: 'When does boarding close?',
    how: 'a closed <details>, with text directly in it',
  },
  { id: 'until-found', question: 'Is there a restaurant?', how: 'hidden="until-found"' },
  {
    id: 'skipped',
    question: 'Where do I leave my key?',
    how: 'content-visibility: hidden, with text directly in it',
  },
]

for (const { id, how, ...text } of hidden) {
  test(`an answer under ${how} earns nothing, and once opened is credited after its question`, async ({
    page,
  }) => {
    await open(page, 'faq')
    const question = count(text.question)
    const answered = await all(page, id)

    // Everything rendered is credited, and the clock stops without
    // crediting any answer.
    await page.clock.runFor(minutes(5))
    const closed = await inspect(page)
    expect(closed.stoppedBy).toBe('zone-empty')
    expect(item(closed, id)).toEqual({ id, letters: question, credited: [[0, 1]] })
    const total = closed.text.reduce((sum, text) => sum + text.letters, 0)
    expect(closed.letters.total).toBe(total)
    expect(closed.letters.credited).toBeCloseTo(total, 6)

    // Opened, the answer starts uncredited below the question's credit. The
    // clock is paused, so that nothing is credited while the test looks. It
    // is paused a second ahead, because the page's time runs on while the
    // test reads it, and the clock cannot be paused in the past. Nothing is
    // left to credit, so that second credits nothing.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
    await answer(page, id, true)
    await rendered(page, id, answered)
    const [[start, end] = []] = item(await inspect(page), id)?.credited ?? []
    expect(start).toBe(0)
    expect(end).toBeCloseTo(question / answered, 9)

    // The answer earns its credit, and the item ends credited with its
    // question and answer, no more.
    await page.clock.runFor(minutes(1))
    const opened = await inspect(page)
    expect(opened.stoppedBy).toBe('zone-empty')
    expect(item(opened, id)?.credited).toEqual([[0, 1]])
    expect(opened.letters.credited).toBeCloseTo(closed.letters.credited + answered - question, 6)
  })
}

test('a credited answer closed, found again and opened again earns nothing more', async ({
  page,
}) => {
  await open(page, 'faq')
  const question = count('How long is the crossing?')
  const answered = await all(page, 'none')
  await answer(page, 'none', true)
  await rendered(page, 'none', answered)
  await page.clock.runFor(minutes(5))
  const credited = await inspect(page)
  expect(item(credited, 'none')?.credited).toEqual([[0, 1]])

  // Closed, the item is credited in full with the question alone, and the
  // answer's credit waits, also when rescan() finds the text again.
  await answer(page, 'none', false)
  await rendered(page, 'none', question)
  await page.evaluate(() => (window as unknown as Fixture).KntntEngagementMetrics.measurer.rescan())
  expect(item(await inspect(page), 'none')).toEqual({
    id: 'none',
    letters: question,
    credited: [[0, 1]],
  })

  // Opened again, it is still credited, and the clock does not start for it.
  await answer(page, 'none', true)
  await rendered(page, 'none', answered)
  const reopened = await inspect(page)
  expect(reopened.stoppedBy).toBe('zone-empty')
  expect(item(reopened, 'none')?.credited).toEqual([[0, 1]])
  await page.clock.runFor(minutes(1))
  const after = await inspect(page)
  expect(after.letters.credited).toBeCloseTo(credited.letters.credited, 6)
  expect(after.metrics.readingTime).toBeCloseTo(credited.metrics.readingTime, 6)
})

test('text in a part with display: contents counts', async ({ page }) => {
  await open(page, 'faq')
  const expected = count('Tickets can be changed free of charge until the day before.')
  expect(item(await inspect(page), 'contents')?.letters).toBe(expected)
})

test('<noscript>, <style> and <script> in a text element add no letters', async ({ page }) => {
  await open(page, 'faq')
  const expected = count('The timetable is printed on every ticket.')
  expect(item(await inspect(page), 'scripted')?.letters).toBe(expected)
})

test('exclude leaves out a part, and an element whose letters all match it', async ({ page }) => {
  await open(page, 'faq', { config: { exclude: '.ad' } })
  const inspection = await inspect(page)
  expect(item(inspection, 'sponsored')?.letters).toBe(count('Book early to get a cabin.'))
  expect(item(inspection, 'advert')).toBeUndefined()
})
