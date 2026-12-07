import { expect, type Page, test } from '@playwright/test'
import { core, expectAllWorking, matomoEvents, openAttacked, overlayShown } from './attack.js'
import { ga4Events } from './ga4.js'
import { recordShadowRoots, shadowRoots } from './helpers.js'

// DOM clobbering (docs/security.md, *Against whom*, 3): markup without any
// script, such as a visitor's comment or an author's post, puts an element
// in the place of a global the library reads. The browser exposes an
// element with an id, or a form or an image with a name, as a property of
// window, and a form or an image with a name as a property of document,
// over the document's own (DOM clobbering). Markup must neither make the
// library throw into the page, nor stop it, nor change what it sends.

/** The article's title, which Matomo's events are named with (ADR-0010). */
const title = 'Why we stopped counting page views'

/**
 * Checks that all four files work on the page, and that the add-ons send
 * what they should: Matomo's events named with the page's title, and GA4's
 * without send_to, since no G- ID is loaded on the page or configured.
 */
async function expectSentAsWithoutMarkup(page: Page): Promise<void> {
  await expectAllWorking(page)
  for (const command of await matomoEvents(page)) expect(command[3]).toBe(title)
  for (const { params } of await ga4Events(page)) expect(params).not.toHaveProperty('send_to')
}

test.describe('markup in the place of the globals on window', () => {
  /**
   * An element for each global that the library and its add-ons read on
   * window, shaped as close to the real one as markup can make it: forms
   * whose fields take the names of the methods called, a collection of two
   * links, one named as a G- ID, and an object element, which Chromium once
   * made callable.
   */
  const markup = [
    '<div id="KntntEngagementMetrics"></div>',
    '<form id="_paq"><input name="push"></form>',
    '<form id="Matomo"><input name="initialized" value="true"><input name="getAsyncTrackers"></form>',
    '<object id="gtag"></object>',
    '<form id="dataLayer"><input name="push"></form>',
    '<a id="google_tag_manager"></a><a id="google_tag_manager" name="G-ATTACKER"></a>',
    '<form id="google_tag_data"><input name="tidr"></form>',
  ].join('')

  test('with the analytics tools absent, nothing throws and the core measures', async ({
    page,
  }) => {
    const requests: string[] = []
    page.on('request', (request) => {
      if (request.resourceType() !== 'document' && !request.url().endsWith('.min.js')) {
        requests.push(request.url())
      }
    })
    const trouble = await openAttacked(page, { markup, analytics: false })
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: true })
    expect((await core(page)).readingTime).toBeGreaterThanOrEqual(10)
    expect(await overlayShown(page)).toBe(true)
    // The elements are still in place: the add-ons replaced none of them.
    expect(
      await page.evaluate(() =>
        ['_paq', 'Matomo', 'gtag', 'dataLayer', 'google_tag_manager', 'google_tag_data'].map(
          (name) => String((window as unknown as Record<string, unknown>)[name]),
        ),
      ),
    ).toEqual([
      '[object HTMLFormElement]',
      '[object HTMLFormElement]',
      '[object HTMLObjectElement]',
      '[object HTMLFormElement]',
      '[object HTMLCollection]',
      '[object HTMLFormElement]',
    ])
    await page.goto('/short.html')
    expect(trouble.errors).toEqual([])
    expect(requests).toEqual([])
  })

  test('beside the analytics tools, the add-ons send as without the markup', async ({ page }) => {
    // The page's own globals, which the stubs define, take precedence over
    // the elements. Google's tag manager and tag data are not on the page,
    // so the elements stand in their place, one named as a G- ID.
    const trouble = await openAttacked(page, { markup })
    await expectSentAsWithoutMarkup(page)
    expect(trouble.errors).toEqual([])
  })
})

/**
 * The properties of document that the library reads, other than
 * currentScript, which has tests of its own below. Each that the markup
 * breaks names its finding.
 *
 * - **A-4:** the Matomo add-on sends `document.title` as the event name
 *   (`createSender()` in packages/matomo/src/send.ts), and a form named
 *   `title` takes its place, so every event is named with the form, which
 *   Matomo's tracker would send as "[object HTMLFormElement]", instead of
 *   the title.
 * - **A-5:** the core and the add-ons call the document's methods and read
 *   its properties as they are, so a form named after one makes them throw
 *   into the page or stop:
 *   - `fonts` throws at start (`document.fonts?.ready` in
 *     packages/core/src/measurer.ts);
 *   - `hasFocus` throws at start, before the core listens to anything, so
 *     that it never measures (packages/core/src/presence.ts);
 *   - `elementFromPoint` throws in every covered-text check
 *     (packages/core/src/coverage.ts);
 *   - `dispatchEvent` throws at the first report, so that the add-ons'
 *     script-tag files get none (`createEmitter()` in
 *     packages/core/src/reporting.ts);
 *   - `addEventListener` throws in all four files, and `createElement` in
 *     the overlay. Every other script on the page that calls them throws
 *     too;
 *   - `visibilityState` keeps the core from ever measuring, as if the page
 *     were hidden, and `querySelector` and `createTreeWalker` make it
 *     measure nothing, with a warning (packages/core/src/text.ts).
 */
const documentProperties: { readonly name: string; readonly finding?: string }[] = [
  { name: 'title', finding: 'A-4' },
  { name: 'fonts', finding: 'A-5' },
  { name: 'hasFocus', finding: 'A-5' },
  { name: 'visibilityState', finding: 'A-5' },
  { name: 'elementFromPoint', finding: 'A-5' },
  { name: 'dispatchEvent', finding: 'A-5' },
  { name: 'addEventListener', finding: 'A-5' },
  { name: 'createElement', finding: 'A-5' },
  { name: 'querySelector', finding: 'A-5' },
  { name: 'createTreeWalker', finding: 'A-5' },
  { name: 'body' },
  { name: 'documentElement' },
  { name: 'readyState' },
  { name: 'removeEventListener' },
  { name: 'createDocumentFragment' },
  { name: 'URL' },
]

test.describe('markup named after a property of document', () => {
  for (const { name, finding } of documentProperties) {
    const id = finding ? `${finding}: ` : ''
    test(`${id}a form named ${name} neither breaks nor changes the library`, async ({ page }) => {
      test.fail(!!finding, `${finding}: markup named ${name} breaks the library`)
      const trouble = await openAttacked(page, { markup: `<form name="${name}"></form>` })
      // The form is in the document's property's place.
      expect(
        await page.evaluate(
          (name) => String((document as unknown as Record<string, unknown>)[name]),
          name,
        ),
      ).toBe('[object HTMLFormElement]')
      await expectSentAsWithoutMarkup(page)
      expect(trouble.errors).toEqual([])
    })
  }
})

test.describe('markup in the place of the script tag (document.currentScript)', () => {
  // While a classic script runs, document.currentScript is its tag, and the
  // script-tag files read their data- attributes from it (ADR-0012). A form
  // or an image named currentScript takes its place, with data- attributes
  // of its own.

  // A-1: the GA4 add-on reads data-measurement-id from document.currentScript
  // without checking that it is a script (packages/gtag/src/iife.ts, boot()
  // in boot.ts). A form named currentScript with a data-measurement-id gives
  // it the IDs, and every event is sent with send_to the attacker's ID, which
  // makes Google load GA for it (docs/security.md, *GA4 add-on*): markup
  // sends the visitors' events to someone else's property.
  test('A-1: the GA4 add-on takes no measurement ID from markup', async ({ page }) => {
    test.fail(true, 'A-1: markup in the place of the script tag sets send_to')
    const trouble = await openAttacked(page, {
      markup: '<form name="currentScript" data-measurement-id="G-ATTACKER"></form>',
    })
    await expectAllWorking(page)
    const events = await ga4Events(page)
    expect(events.length).toBeGreaterThan(0)
    for (const { params } of events) expect(params).not.toHaveProperty('send_to')
    expect(trouble.errors).toEqual([])
  })

  // A-2: the core reads its settings from document.currentScript without
  // checking that it is a script (packages/core/src/iife.ts, boot() in
  // boot.ts). A form named currentScript takes the place of the site's tag:
  // the site's own settings are lost, and the markup's apply, here
  // data-start="manual", which keeps the core from ever starting.
  test('A-2: the core takes its settings from its own tag, not from markup', async ({ page }) => {
    test.fail(true, 'A-2: markup in the place of the script tag sets the core')
    await openAttacked(page, {
      attributes: { core: { 'data-reading-speed': '900' } },
      markup: '<form name="currentScript" data-start="manual" data-reading-speed="7"></form>',
    })
    const config = await page.evaluate(
      () =>
        (
          window as unknown as {
            KntntEngagementMetrics: {
              measurer: { inspect(): { config: { readingSpeed: number } } }
            }
          }
        ).KntntEngagementMetrics.measurer.inspect().config,
    )
    expect(config.readingSpeed).toBe(900)
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: true })
  })

  // A-3: the overlay reads data-mode and data-hotkey from
  // document.currentScript without checking that it is a script
  // (packages/overlay/src/iife.ts, boot() in boot.ts). An image named
  // currentScript sets its mode. The overlay is never to run in production
  // (docs/security.md, *Overlay*).
  test('A-3: the overlay takes its mode from its own tag, not from markup', async ({ page }) => {
    test.fail(true, 'A-3: markup in the place of the script tag sets the overlay')
    await recordShadowRoots(page)
    await openAttacked(page, { markup: '<img name="currentScript" data-mode="check">' })
    // Inspect mode, the default, shows the HUD; check mode only a Start button.
    const buttons = await page.evaluate((key) => {
      const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
      return [...(root?.querySelectorAll('button') ?? [])].map((button) => button.textContent)
    }, shadowRoots)
    expect(buttons).not.toContain('Start')
  })
})
