import { expect, type Page, test } from '@playwright/test'
import {
  count,
  countHitTests,
  countMeasurements,
  hitTests,
  inspect,
  item,
  letters,
  measurements,
  minutes,
  open,
  openCase,
  ratioMilestones,
  ratioReports,
  record,
  seconds,
} from './helpers.js'

// Text out of sight sideways, beside the window or beside a box around it
// that clips it sideways, is not rendered until more than half of it shows,
// and neither is text above the top of the page (ADR-0016). clipped.html
// and carousel.html fit in the window, so their zone is the whole window and
// all the text in sight is credited within a minute.

/** The text that clipped.html shows in every case: the title, the lead and the paragraph after the case. */
const shownText = (page: Page) => letters(page, '#title, #lead, #after')

/** The heading that the cases at -9999px move out of sight. */
const heading = 'Skip straight to the content'

for (const [name, where] of [
  ['left', 'left of the window'],
  ['right', 'right of the window'],
  ['top', 'above the top of the page'],
] as const) {
  test(`a heading moved ${where} has no letters and covers nothing`, async ({ page }) => {
    await openCase(page, 'clipped', name)
    await record(page)
    const shown = await shownText(page)
    expect(count(heading)).toBe(24)

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(item(credited, 'clipped')?.letters).toBe(0)
    expect(credited.covered).toEqual([])
    // The paragraph after it, which the heading lies over, is credited in full.
    expect(item(credited, 'after')?.credited).toEqual([[0, 1]])
    expect(credited.letters.total).toBe(shown)
    expect(credited.metrics.readingRatio).toBe(1)
    expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown), 6)
    expect(await ratioReports(page)).toEqual(ratioMilestones)

    // Once the text is credited, an idle page makes no hit tests.
    await countHitTests(page)
    await page.clock.runFor(minutes(2))
    expect(await hitTests(page)).toBe(0)
  })
}

test('a span moved left of the window inside a paragraph adds no letters', async ({ page }) => {
  await openCase(page, 'clipped', 'left-part')
  const shown = await shownText(page)
  // The paragraph's letters that the eye sees.
  const visible = (await letters(page, '#clipped')) - (await letters(page, '#clipped span'))

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(visible)
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + visible), 6)
})

test('a heading whose text is moved aside by text-indent counts, as before', async ({ page }) => {
  // Its box stays in sight, so its letters count and are credited, though
  // nobody can see them. Finding the text's own position would cost more
  // than it saves (ADR-0016).
  await openCase(page, 'clipped', 'indent')
  const shown = await shownText(page)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(count(heading))
  expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + count(heading)), 6)
})

test('a paragraph wider than the window counts all its letters', async ({ page }) => {
  await openCase(page, 'clipped', 'wide')
  const shown = await shownText(page)
  const all = await letters(page, '#clipped')
  const { width, window } = await page.$eval('#clipped', (node) => ({
    width: node.getBoundingClientRect().width,
    window: innerWidth,
  }))
  expect(width).toBeGreaterThan(window)

  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.letters).toBe(all)
  expect(credited.covered).toEqual([])
  expect(credited.letters.total).toBe(shown + all)
  expect(credited.metrics.readingRatio).toBe(1)
})

/**
 * Moves clipped.html's panel so that `share` of its width lies beside the
 * window, as the page's own script would slide it in.
 */
const slide = (page: Page, share: number) =>
  page.$eval(
    '.fold',
    (panel, share) => {
      ;(panel as HTMLElement).style.transform = `translateX(${share * 100}%)`
    },
    share,
  )

/**
 * Lets the browser render and deliver what its observers saw. Waited for in
 * real time, because the page's clock, timers and animation frames are fake.
 */
const rendered = (page: Page) => page.waitForTimeout(250)

test('a fixed panel that slides in counts once more than half of it is in, and is credited', async ({
  page,
}) => {
  await openCase(page, 'clipped', 'panel')
  await record(page)
  const shown = await shownText(page)
  const panel = await letters(page, '#clipped')
  await page.clock.runFor(minutes(1))
  expect(item(await inspect(page), 'clipped')?.letters).toBe(0)

  // 40 % of it in, which changes no size.
  await slide(page, 0.6)
  await rendered(page)
  expect(item(await inspect(page), 'clipped')?.letters).toBe(0)
  // 60 % in.
  await slide(page, 0.4)
  await expect.poll(async () => item(await inspect(page), 'clipped')?.letters).toBe(panel)

  // The covered-text check samples it where it shows now, on top, so its own
  // text is not taken to be covered.
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(item(credited, 'clipped')?.credited).toEqual([[0, 1]])
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
  expect(credited.metrics.readingTime).toBeCloseTo(seconds(shown + panel), 6)
})

/** carousel.html's own script, as a site's would be. */
interface Carousel {
  show(index: number): void
}

/** Opens carousel.html with the carousel `name`, which moves only when the test moves it, at once. */
const openCarousel = (page: Page, name: string) =>
  open(page, 'carousel', { query: { case: name, autoplay: '0', transition: '0' } })

/** Moves the carousel to slide `index`, from 0, or a share of the way to the next. */
const show = (page: Page, index: number) =>
  page.evaluate((index) => (window as unknown as Carousel).show(index), index)

/** The letters of each slide's caption, as the library counts them. */
const captions = async (page: Page) =>
  (await inspect(page)).text.filter(({ id }) => id.startsWith('caption-')).map((t) => t.letters)

for (const { name, how, partly } of [
  { name: 'transform', how: 'a carousel narrower than the window', partly: true },
  { name: 'scroll-snap', how: 'a scroll-snap carousel', partly: false },
  { name: 'wide', how: 'a carousel as wide as the window', partly: true },
]) {
  test(`${how}: only the shown slide counts, and it is credited`, async ({ page }) => {
    await openCarousel(page, name)
    const first = await letters(page, '#caption-1')
    expect(await captions(page)).toEqual([first, 0, 0, 0])

    await page.clock.runFor(minutes(1))
    const credited = await inspect(page)
    expect(item(credited, 'caption-1')?.credited).toEqual([[0, 1]])
    expect(credited.covered).toEqual([])
    expect(credited.metrics.readingRatio).toBe(1)

    // Once it is credited, an idle page makes no hit tests.
    await countHitTests(page)
    await page.clock.runFor(minutes(2))
    expect(await hitTests(page)).toBe(0)
  })

  test(`${how}: the next slide counts once more than half of it is in, and the shown one stops`, async ({
    page,
  }) => {
    await openCarousel(page, name)
    const [first, second] = [await letters(page, '#caption-1'), await letters(page, '#caption-2')]
    await page.clock.runFor(minutes(1))
    const before = (await inspect(page)).metrics.readingTime

    // 40 % of the next slide in, which changes no size. A scroll-snap
    // carousel snaps to whole slides.
    if (partly) {
      await show(page, 0.4)
      await rendered(page)
      expect(await captions(page)).toEqual([first, 0, 0, 0])
    }
    await show(page, partly ? 0.6 : 1)
    await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
    await page.clock.runFor(minutes(1))
    const read = await inspect(page)
    expect(item(read, 'caption-2')?.credited).toEqual([[0, 1]])
    expect(read.metrics.readingTime).toBeCloseTo(before + seconds(second), 6)

    // Moved back, the first slide keeps its credit, and the clock does not
    // run for it.
    await show(page, 0)
    await expect.poll(() => captions(page)).toEqual([first, 0, 0, 0])
    const back = await inspect(page)
    expect(item(back, 'caption-1')?.credited).toEqual([[0, 1]])
    expect(back.stoppedBy).toBe('zone-empty')
    await page.clock.runFor(minutes(1))
    expect((await inspect(page)).metrics.readingTime).toBeCloseTo(read.metrics.readingTime, 6)
  })
}

test('a carousel that shows less than half of the next slide does not count it', async ({
  page,
}) => {
  await openCarousel(page, 'peek')
  const first = await letters(page, '#caption-1')
  expect(await captions(page)).toEqual([first, 0, 0, 0])
  await page.clock.runFor(minutes(1))
  const credited = await inspect(page)
  expect(credited.covered).toEqual([])
  expect(credited.metrics.readingRatio).toBe(1)
})

test('a carousel moved by a transition counts the slide it moves to', async ({ page }) => {
  // The transition runs in real time. When it ends, the observer reports the
  // slides where they are.
  await open(page, 'carousel', { query: { autoplay: '0', transition: '500' } })
  const second = await letters(page, '#caption-2')
  await show(page, 1)
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

/**
 * Opens carousel.html with a transition of 500 ms, moves it to the second
 * slide and holds the transition three quarters of the way, where more than
 * half of that slide is in, as if it never ended. Nothing is observed for
 * sight while it runs, so the first slide still counts.
 *
 * @returns The letters of the second slide's caption.
 */
const holdTransition = async (page: Page) => {
  await open(page, 'carousel', { query: { autoplay: '0', transition: '500' } })
  const [first, second] = [await letters(page, '#caption-1'), await letters(page, '#caption-2')]
  await show(page, 1)
  await page.evaluate(() => {
    const [transition] = document.getAnimations()
    transition?.pause()
    if (transition) transition.currentTime = 375
  })
  await rendered(page)
  expect(await captions(page)).toEqual([first, 0, 0, 0])
  return second
}

test('a carousel moved by a transition counts the slide it moves to only when the transition ends', async ({
  page,
}) => {
  // Nothing is observed for sight while a transform transition runs, because
  // Chromium would then run the main thread on every frame of it (ADR-0016).
  const second = await holdTransition(page)

  await page.evaluate(() => document.getAnimations()[0]?.finish())
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

test('a transition that never ends leaves sight unobserved for 2 s at most', async ({ page }) => {
  const second = await holdTransition(page)

  // The guard observes again, and the first reports find the slide in.
  await page.clock.runFor(2000)
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

/**
 * Opens carousel.html, starts a transform transition elsewhere on the page
 * with `elsewhere`, and then moves the carousel to the second slide at once,
 * with no transition of its own. Nothing is observed for sight while the
 * other transition runs, so the first slide still counts.
 *
 * @param elsewhere - Starts a transform transition elsewhere on the page,
 *   whose end never reaches the core.
 * @returns The letters of the second slide's caption.
 */
const moveWhileTransitionRuns = async (page: Page, elsewhere: () => Promise<void>) => {
  await openCarousel(page, 'transform')
  const [first, second] = [await letters(page, '#caption-1'), await letters(page, '#caption-2')]
  await elsewhere()
  await show(page, 1)
  await rendered(page)
  expect(await captions(page)).toEqual([first, 0, 0, 0])
  return second
}

test('a transition removed with its element leaves sight unobserved for 2 s at most', async ({
  page,
}) => {
  // Its cancel cannot reach the document once the element is gone.
  const second = await moveWhileTransitionRuns(page, async () => {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const toast = document.body.appendChild(document.createElement('div'))
          toast.id = 'toast'
          toast.style.transition = 'transform 10s'
          // Its style before the change, which the transition starts from.
          toast.style.transform = getComputedStyle(toast).transform
          toast.addEventListener('transitionrun', () => resolve(), { once: true })
          toast.style.transform = 'translateX(100px)'
        }),
    )
    await page.$eval('#toast', (toast) => toast.remove())
  })

  await page.clock.runFor(2000)
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

test('a transition restarted on every frame leaves sight unobserved for 2 s at most', async ({
  page,
}) => {
  // As on an element that follows the pointer: its transition is cancelled
  // and runs again on every frame, so it never ends.
  const second = await moveWhileTransitionRuns(page, async () => {
    await page.evaluate(() => {
      const follower = document.body.appendChild(document.createElement('div'))
      follower.style.cssText =
        'position: fixed; top: 0; left: 0; width: 8px; height: 8px; transition: transform 300ms linear'
      let x = 0
      const step = () => {
        x = (x + 7) % 300
        follower.style.transform = `translateX(${x}px)`
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    await rendered(page)
  })

  // The guard observes again, and the restarts that come before the first
  // reports do not pause the observer before it has found the slide in.
  await page.clock.runFor(2000)
  await expect.poll(() => captions(page)).toEqual([0, second, 0, 0])
})

test('scrolling a long article to the bottom and back measures nothing', async ({ page }) => {
  // Most reports would come from text that keeps its place sideways while
  // the window scrolls, and must not lead to a measurement. Before text out
  // of sight was left out, scrolling measured nothing either.
  await open(page, 'article')
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  await rendered(page)
  await countMeasurements(page)
  for (const y of [...Array(21).keys(), ...[...Array(20).keys()].reverse()]) {
    await page.evaluate(
      (target) =>
        new Promise<void>((resolve) => {
          if (Math.abs(window.scrollY - target) < 1) return resolve()
          window.addEventListener('scroll', () => resolve(), { once: true })
          window.scrollTo(0, target)
        }),
      (end * y) / 20,
    )
  }
  await rendered(page)
  expect(await measurements(page)).toBe(0)
})
