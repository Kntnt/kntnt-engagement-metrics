import { join } from 'node:path'
import type { Measurer } from '../../packages/core/src/types.js'
import {
  collect,
  core,
  expectAllWorking,
  matomoEvents,
  openAttacked,
  overlayShown,
  type Trouble,
} from './attack.js'
import { ga4Events } from './ga4.js'
import {
  addScripts,
  countHitTests,
  fakeVisibility,
  hitTests,
  open,
  recordShadowRoots,
  scrollTo,
  setVisibility,
  shadowRoots,
  stubMatomo,
} from './helpers.js'
import { expect, type Page, test } from './test.js'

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

/**
 * Calls reset() and counts the core's end events that it dispatches. The
 * count listens through the prototype, for a form may shadow the
 * document's addEventListener.
 */
const endsOfReset = (page: Page) =>
  page.evaluate(() => {
    let ends = 0
    const count = () => ends++
    const type = 'kntnt-engagement-metrics:end'
    EventTarget.prototype.addEventListener.call(document, type, count)
    ;(
      window as unknown as { KntntEngagementMetrics: { measurer: Measurer } }
    ).KntntEngagementMetrics.measurer.reset()
    EventTarget.prototype.removeEventListener.call(document, type, count)
    return ends
  })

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

  // C-8b: the core's script-tag file, and the overlay's, read the namespace
  // to tell whether a copy of the core has already run. A frame named
  // KntntEngagementMetrics puts its window there, and a sandboxed frame's
  // window is of another origin, whose properties throw when read. An
  // embedded object is a function in Chromium. None of them is the core.
  for (const element of [
    '<iframe name="KntntEngagementMetrics" sandbox></iframe>',
    '<embed name="KntntEngagementMetrics">',
    '<object name="KntntEngagementMetrics"></object>',
  ]) {
    test(`C-8b: ${element} neither stops the core nor throws`, async ({ page }) => {
      const trouble = await openAttacked(page, { markup: element })
      await expectSentAsWithoutMarkup(page)
      expect(trouble.errors).toEqual([])
    })
  }

  // C-8b, the overlay: without the core on the page, the namespace that
  // the overlay looks for is the window of a frame of that name. A
  // sandboxed frame's window is of another origin, and the overlay threw
  // into the page when it read the brand.
  test('C-8b: a sandboxed frame in the place of the namespace, without the core, does not make the overlay throw', async ({
    page,
  }) => {
    await page.route('**/kntnt-engagement-metrics.min.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    )
    const trouble = await openAttacked(page, {
      markup: '<iframe name="KntntEngagementMetrics" sandbox></iframe>',
    })
    await page.clock.runFor(1_000)
    expect(trouble.errors).toEqual([])
    expect(trouble.warnings).toContain(
      'Kntnt Engagement Metrics overlay: the core is not loaded; load kntnt-engagement-metrics.min.js too',
    )
  })

  // The core tells whether the browser has the scrollend event by its
  // handler property. In a browser without it, Safari before 26.2, an
  // element with the id onscrollend took window's property, and the core
  // waited for a scrollend that never came: a scroll never ended, and the
  // covered-text check that the end of a scroll runs never ran.
  test('an element with the id onscrollend does not hide that the browser lacks scrollend', async ({
    page,
  }) => {
    // Chromium made to look like a browser without scrollend: no handler
    // property, and no scrollend event that reaches the core.
    await page.addInitScript(() => {
      for (const target of [window, Window.prototype, Document.prototype, HTMLElement.prototype]) {
        Reflect.deleteProperty(target, 'onscrollend')
      }
      addEventListener('scrollend', (event) => event.stopImmediatePropagation(), true)
    })
    const trouble = await openAttacked(page, { markup: '<div id="onscrollend"></div>' })
    expect(await page.evaluate(() => 'onscrollend' in window)).toBe(true)
    // The check at start is done. The next that the clock's period would
    // run is due 3 s after it, so a check before then ends a scroll.
    await page.clock.runFor(1_000)
    await countHitTests(page)
    await scrollTo(page, 100)
    await page.clock.runFor(400)
    expect(await hitTests(page)).toBeGreaterThan(0)
    expect(trouble.errors).toEqual([])
  })
})

/**
 * The properties of document that the library reads, other than
 * currentScript, which has tests of its own below. Each that the markup
 * broke names its finding. Every property of the document is tested
 * below as well, all in one page.
 *
 * - **A-4:** the Matomo add-on sent `document.title` as the event name
 *   (`createSender()` in packages/matomo/src/send.ts), and a form named
 *   `title` took its place, so every event was named with the form, which
 *   Matomo's tracker sends as "[object HTMLFormElement]", instead of the
 *   title.
 * - **A-5:** the core and the add-ons called the document's methods and
 *   read its properties as they were, so a form named after one made them
 *   throw into the page or stop:
 *   - `fonts` threw at start (packages/core/src/measurer.ts);
 *   - `hasFocus` threw at start, before the core listened to anything, so
 *     that it never measured (packages/core/src/presence.ts);
 *   - `elementFromPoint` threw in every covered-text check
 *     (packages/core/src/coverage.ts);
 *   - `dispatchEvent` threw at the first report, so that the add-ons'
 *     script-tag files got none (`createEmitter()` in
 *     packages/core/src/reporting.ts);
 *   - `addEventListener` threw in all four files, and `createElement` in
 *     the overlay, as they still do in any other script on the page that
 *     calls them;
 *   - `visibilityState` kept the core from ever measuring, as if the page
 *     were hidden, and `querySelector` and `createTreeWalker` made it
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
  { name: 'contains' },
]

test.describe('markup named after a property of document', () => {
  for (const { name, finding } of documentProperties) {
    const id = finding ? `${finding}: ` : ''
    test(`${id}a form named ${name} neither breaks nor changes the library`, async ({ page }) => {
      const trouble = await openAttacked(page, { markup: `<form name="${name}"></form>` })
      // The form is in the document's property's place.
      expect(
        await page.evaluate(
          (name) => String((document as unknown as Record<string, unknown>)[name]),
          name,
        ),
      ).toBe('[object HTMLFormElement]')
      await expectSentAsWithoutMarkup(page)
      // reset() ends the page view with the core's end event, on which the
      // add-ons send or drop what waits for their tool. A form named
      // dispatchEvent must not stop it, as it stopped the reports (A-5).
      expect(await endsOfReset(page)).toBe(1)
      expect(trouble.errors).toEqual([])
    })
  }

  // Every property of the document, as the browser has them on the
  // document's prototypes, each with a form of its own, all in one page, so
  // that a property that the library starts to read later is covered too.
  test('a form named after each property of the document neither breaks nor changes the library', async ({
    page,
  }) => {
    await page.goto('about:blank')
    const names = await page.evaluate(() => {
      const names = new Set<string>()
      for (
        let proto = Object.getPrototypeOf(document);
        proto;
        proto = Object.getPrototypeOf(proto)
      ) {
        for (const name of Object.getOwnPropertyNames(proto)) names.add(name)
      }
      return [...names]
    })
    expect(names.length).toBeGreaterThan(200)
    const trouble = await openAttacked(page, {
      markup: names.map((name) => `<form name="${name}"></form>`).join(''),
    })
    // The forms are in the document's properties' places.
    const shadowed = await page.evaluate(
      (names) =>
        names.filter((name) => {
          const value = (document as unknown as Record<string, unknown>)[name]
          return Object.prototype.toString.call(value) === '[object HTMLFormElement]'
        }).length,
      names,
    )
    expect(shadowed).toBe(names.length)
    await expectSentAsWithoutMarkup(page)
    expect(await endsOfReset(page)).toBe(1)
    expect(trouble.errors).toEqual([])
  })

  // With observe, a change in the text root while the page is hidden waits
  // until it is shown, and the core asks the document whether it is. A
  // form named visibilityState must not make it wait while the page shows.
  // The text is read at once at this speed, so that no timer runs but the
  // one that the change sets, and the added paragraph is hidden, so that no
  // size changes and the size observer sets none either.
  test('a form named visibilityState keeps no text added with data-observe from being found', async ({
    page,
  }) => {
    const trouble = collect(page)
    await open(page, 'short', { config: { observe: true, readingSpeed: 1_000_000 } })
    await page.clock.runFor(1_000)
    const inspected = () =>
      page.evaluate(() => {
        const { stoppedBy, text } = (
          window as unknown as { KntntEngagementMetrics: { measurer: Measurer } }
        ).KntntEngagementMetrics.measurer.inspect()
        return { stoppedBy, text: text.length }
      })
    const before = await inspected()
    expect(before.stoppedBy).toBe('zone-empty')
    await page.evaluate(() => {
      const form = document.createElement('form')
      form.setAttribute('name', 'visibilityState')
      form.hidden = true
      document.body.append(form)
      const added = document.createElement('p')
      added.hidden = true
      added.textContent = 'The office reopens on Monday at nine.'
      document.querySelector('article')?.append(added)
    })
    await page.clock.runFor(1_000)
    expect((await inspected()).text).toBe(before.text + 1)
    expect(trouble.errors).toEqual([])
    expect(trouble.warnings.filter((warning) => warning.includes('Kntnt'))).toEqual([])
  })
  // K-32: check mode parsed document.URL to strip its query, and a form or
  // an image named URL took its place, which does not parse as an address.
  // Stop threw into the page, and no result was offered. The overlay reads
  // the address through the document's prototype, so that Stop offers the
  // page's own address, without its query.
  for (const tag of ['form', 'img']) {
    test(`K-32: check mode's Stop offers the page's address beside <${tag} name="URL">`, async ({
      page,
    }) => {
      await recordShadowRoots(page)
      const trouble = await openAttacked(page, {
        attributes: { overlay: { 'data-mode': 'check' } },
        markup: tag === 'img' ? '<img name="URL">' : '<form name="URL"></form>',
      })
      expect(await page.evaluate(() => String(document.URL))).toMatch(/^\[object HTML/)
      const press = (label: string) =>
        page.evaluate(
          ({ key, label }) => {
            const [root] =
              (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
            const button = [...(root?.querySelectorAll('button') ?? [])].find(
              (button) => button.textContent === label,
            )
            button?.click()
            return !!button
          },
          { key: shadowRoots, label },
        )
      expect(await press('Start')).toBe(true)
      await page.clock.runFor(2_000)
      expect(await press('Stop')).toBe(true)
      const offered = await page.evaluate((key) => {
        const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
        const buttons = [...(root?.querySelectorAll('button') ?? [])].map(
          (button) => button.textContent,
        )
        return { buttons, json: root?.querySelector('textarea')?.value ?? '' }
      }, shadowRoots)
      expect(offered.buttons).toEqual(['Copy JSON', 'Start'])
      const address = new URL(page.url())
      address.search = ''
      address.hash = ''
      expect(JSON.parse(offered.json)).toMatchObject({
        url: address.href,
        title: await page.title(),
      })
      expect(trouble.errors).toEqual([])
    })
  }

  // inspect() lists only text in the page's own document tree, which it asks
  // the document's contains. A form named contains takes the method's place,
  // and inspect() would throw, or, with something that answers, list text
  // removed from the page, which a script that comes later could then read.
  test('a form named contains keeps inspect() from listing text removed from the page', async ({
    page,
  }) => {
    const trouble = await openAttacked(page, { markup: '<form name="contains"></form>' })
    const listed = await page.evaluate(() => {
      const { measurer } = (window as unknown as { KntntEngagementMetrics: { measurer: Measurer } })
        .KntntEngagementMetrics
      const before = measurer.inspect().text.map(({ node }) => node)
      const removed = before[1]
      removed?.remove()
      const after = measurer.inspect().text.map(({ node }) => node)
      return { before: before.length, after: after.length, kept: after.some((n) => n === removed) }
    })
    expect(listed.before).toBeGreaterThan(2)
    expect(listed).toEqual({ before: listed.before, after: listed.before - 1, kept: false })
    expect(trouble.errors).toEqual([])
  })

  // Neither <html> nor <body> is ever the page's frame (ADR-0016): the walk
  // up from the text stops below <body>, or at <html> for text outside
  // <body>, and the core knows both through the document's prototype. A
  // form named body would otherwise take <body>'s place, so that the walk
  // went on past it: a <body> that scrolls on its own, as below, would end
  // the zone at its own bottom, though the window has no frame. With a form
  // named documentElement as well, the walk went on to <html>, which
  // overflow-x: hidden, common on sites, made the frame, and the zone ended
  // at the bottom of the first screen.
  for (const { names, frame, style, y, zone } of [
    {
      names: ['body'],
      frame: 'body',
      style: 'html { height: 100%; overflow: hidden } body { height: 60%; overflow-y: auto }',
      y: 0,
      // The overlay's boxes, placed on the document, keep it higher than
      // the window, so the zone's bottom is the usual 80 %. Cut to <body>,
      // it would end at 60 %.
      zone: [0, 0.8] as const,
    },
    {
      names: ['body', 'documentElement'],
      frame: 'html',
      style: 'html { overflow-x: hidden }',
      y: 2,
      zone: [0.1, 0.8] as const,
    },
  ]) {
    const forms = names.map((name) => `<form name="${name}"></form>`).join('')
    const subject =
      names.length > 1 ? 'forms named body and documentElement do' : 'a form named body does'
    test(`${subject} not make <${frame}> the page's frame`, async ({ page }) => {
      const trouble = await openAttacked(page, { markup: `<style>${style}</style>${forms}` })
      const height = await page.evaluate(() => window.innerHeight)
      // Scrolled y screens down, with the window's own scroll, which the
      // helpers would read through the form named documentElement.
      if (y) {
        await page.evaluate(
          (top) =>
            new Promise<void>((resolve) => {
              window.addEventListener('scroll', () => resolve(), { once: true })
              window.scrollTo(0, top)
            }),
          y * height,
        )
      }
      const inspected = await page.evaluate(() => {
        const { zone, stoppedBy } = (
          window as unknown as { KntntEngagementMetrics: { measurer: Measurer } }
        ).KntntEngagementMetrics.measurer.inspect()
        return { zone, stoppedBy }
      })
      expect(inspected).toEqual({
        zone: { top: zone[0] * height, bottom: zone[1] * height },
        stoppedBy: null,
      })
      expect(trouble.errors).toEqual([])
    })
  }

  // K-19: the Matomo add-on listens for the core's end event, and its ESM
  // entry, registerMatomo(), listened through the document itself, so a
  // form named addEventListener made it throw into the site's own code, and
  // Matomo got nothing. Its listeners go through the prototype, as the
  // script-tag file's do (A-5).
  test('K-19: registerMatomo() beside a form named addEventListener neither throws nor keeps Matomo from its reports', async ({
    page,
  }) => {
    const trouble = collect(page)
    await page.clock.install()
    await stubMatomo(page)
    // The ESM builds, with an import map in place of a bundler.
    await page.route('**/esm/*/index.js', (route) => {
      const name = new URL(route.request().url()).pathname.split('/')[2]
      return route.fulfill({ path: join(process.cwd(), `packages/${name}/dist/index.js`) })
    })
    const map = JSON.stringify({
      imports: {
        '@kntnt/engagement-metrics': '/esm/core/index.js',
        '@kntnt/engagement-metrics-matomo': '/esm/matomo/index.js',
      },
    })
    const site = `
      import { createMeasurer } from '@kntnt/engagement-metrics'
      import { registerMatomo } from '@kntnt/engagement-metrics-matomo'
      const measurer = createMeasurer()
      try {
        registerMatomo(measurer)
        window.registered = 'registered'
      } catch (error) {
        window.registered = String(error)
      }
      window.esmMeasurer = measurer
      measurer.start()`
    await page.route(
      (url) => url.pathname === '/article.html',
      async (route) => {
        const response = await route.fetch()
        const body = (await response.text())
          .replace(
            /<script src="\/kntnt-engagement-metrics\.min\.js"[^>]*><\/script>/,
            `<script type="importmap">${map}</script><script type="module">${site}</script>`,
          )
          .replace(/<body[^>]*>/, (open) => `${open}<form name="addEventListener"></form>`)
        await route.fulfill({ response, body })
      },
    )
    // A module script runs before the document's load, which goto() waits for.
    await page.goto('/article.html')
    const esm = () =>
      page.evaluate(() => {
        const page = window as unknown as { registered: string; esmMeasurer: Measurer }
        return { registered: page.registered, running: page.esmMeasurer.isRunning }
      })
    expect(await esm()).toEqual({ registered: 'registered', running: true })
    await page.clock.runFor(10_500)
    expect(await matomoEvents(page)).toContainEqual(['trackEvent', 'Reading', 'read 10s', title])
    // reset() ends the page view, and the add-on hears the end.
    await page.evaluate(() => (window as unknown as { esmMeasurer: Measurer }).esmMeasurer.reset())
    expect(await matomoEvents(page)).toContainEqual(
      expect.arrayContaining(['trackEvent', 'Reading', 'read time']),
    )
    expect(trouble.errors).toEqual([])
  })

  // K-3: the GA4 add-on holds the reports for a configured ID that the page
  // has not loaded, and sends them when the page is hidden once it has
  // (ADR-0011). Its connect.ts listened for the hide with the document's
  // addEventListener and read the document's visibilityState as they were.
  // A form named addEventListener made registerGtag() throw into the site's
  // code, and the script-tag file send nothing. One named visibilityState
  // kept what waited from going when the page was hidden.
  test('K-3: the GA4 add-on holds and sends beside forms named addEventListener and visibilityState', async ({
    page,
  }) => {
    await page.addInitScript<DocumentVisibilityState>(fakeVisibility, 'visible')
    const trouble = await openAttacked(page, {
      markup: '<form name="addEventListener"></form><form name="visibilityState"></form>',
      attributes: { gtag: { 'data-measurement-id': 'G-CCC333' } },
    })
    // The forms are in the document's properties' places.
    expect(
      await page.evaluate(() => [
        String(document.addEventListener),
        String(document.visibilityState),
      ]),
    ).toEqual(['[object HTMLFormElement]', '[object HTMLFormElement]'])
    // The page has not loaded the ID, so the reports wait for it.
    await expectAllWorking(page, 10.5, { ga4Sent: false })
    // The page loads it, as a site may once the visitor has consented, and
    // what waited goes when the page is hidden.
    await page.evaluate(() => {
      ;(window as unknown as Record<string, unknown>).google_tag_manager = { 'G-CCC333': {} }
    })
    await setVisibility(page, 'hidden')
    const events = await ga4Events(page)
    expect(events.map(({ name }) => name)).toContain('read_10s')
    for (const { params } of events) expect(params.send_to).toEqual(['G-CCC333'])
    expect(trouble.errors).toEqual([])
  })
})

test.describe('markup in the place of the script tag (document.currentScript)', () => {
  // While a classic script runs, document.currentScript is its tag, and the
  // script-tag files read their data- attributes from it (ADR-0012). A form
  // or an image named currentScript takes its place, with data- attributes
  // of its own.

  /** An element of `tag` named currentScript, with these attributes. */
  const named = (tag: string, attributes: string) => {
    const element = `<${tag} name="currentScript" ${attributes}>`
    return ['img', 'embed'].includes(tag) ? element : `${element}</${tag}>`
  }

  // A-1: the GA4 add-on read data-measurement-id from document.currentScript
  // as the document gave it (packages/gtag/src/iife.ts, boot() in boot.ts),
  // not through its prototype. A form named currentScript with a
  // data-measurement-id gave it the IDs, and every event was sent with
  // send_to the attacker's ID, which makes Google load GA for it
  // (docs/security.md, *GA4 add-on*): markup sent the visitors' events to
  // someone else's property. An image, an embed or an object named
  // currentScript takes the place as a form does.
  for (const tag of ['form', 'img', 'embed', 'object']) {
    test(`A-1: the GA4 add-on takes no measurement ID from <${tag} name="currentScript">`, async ({
      page,
    }) => {
      const trouble = await openAttacked(page, {
        markup: named(tag, 'data-measurement-id="G-ATTACKER"'),
      })
      await expectAllWorking(page)
      const events = await ga4Events(page)
      expect(events.length).toBeGreaterThan(0)
      for (const { params } of events) expect(params).not.toHaveProperty('send_to')
      expect(trouble.errors).toEqual([])
    })
  }

  test('the GA4 add-on still takes the measurement ID of its own tag', async ({ page }) => {
    // The page loads both IDs, for the add-on sends only to configured IDs
    // that the page has loaded (ADR-0011). Had it taken the markup's, the
    // events would go to the attacker's.
    await page.addInitScript(() => {
      ;(window as unknown as Record<string, unknown>).google_tag_manager = {
        'G-SITE': {},
        'G-ATTACKER': {},
      }
    })
    await openAttacked(page, {
      attributes: { gtag: { 'data-measurement-id': 'G-SITE' } },
      markup: named('form', 'data-measurement-id="G-ATTACKER"'),
    })
    await expectAllWorking(page)
    for (const { params } of await ga4Events(page)) {
      expect(params).toHaveProperty('send_to', ['G-SITE'])
    }
  })

  // A-2: the core read its settings from document.currentScript as the
  // document gave it (packages/core/src/iife.ts), not through its
  // prototype. A form named currentScript took the place of the site's tag:
  // the site's own settings were lost, and the markup's applied, here
  // data-start="manual", which kept the core from ever starting. An image,
  // an embed or an object named currentScript takes the place as a form
  // does.
  for (const tag of ['form', 'img', 'embed', 'object']) {
    test(`A-2: the core takes its settings from its own tag, not from <${tag} name="currentScript">`, async ({
      page,
    }) => {
      await openAttacked(page, {
        attributes: { core: { 'data-reading-speed': '900' } },
        markup: named(tag, 'data-start="manual" data-reading-speed="7"'),
      })
      // The element is in the place of the tag, once the scripts have run.
      expect(await page.evaluate(() => String(document.currentScript))).not.toBe('null')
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
  }

  // A-3: the overlay read data-mode and data-hotkey from
  // document.currentScript as the document gave it, not through its prototype
  // (packages/overlay/src/iife.ts, boot() in boot.ts). An image named
  // currentScript set its mode. The overlay is never to run in production
  // (docs/security.md, *Overlay*).
  for (const tag of ['form', 'img', 'embed', 'object']) {
    test(`A-3: the overlay takes its mode from its own tag, not from <${tag} name="currentScript">`, async ({
      page,
    }) => {
      await recordShadowRoots(page)
      await openAttacked(page, { markup: named(tag, 'data-mode="check"') })
      expect(await overlayMode(page)).toBe('inspect')
    })
  }

  test('the overlay still takes the mode of its own tag', async ({ page }) => {
    await recordShadowRoots(page)
    await openAttacked(page, {
      attributes: { overlay: { 'data-mode': 'check' } },
      markup: named('img', 'data-mode="inspect"'),
    })
    expect(await overlayMode(page)).toBe('check')
  })

  // A site may load the files with script tags inside inline SVG. Such a
  // tag runs as a classic script, and document.currentScript is its tag, an
  // SVGScriptElement with data- attributes of its own, which each file
  // takes its settings from as from an HTML script tag. The page loads two
  // GA4 IDs, so that the add-on, without its tag's ID, would send to both.
  test('each file takes its settings from its own tag inside inline SVG', async ({ page }) => {
    await recordShadowRoots(page)
    await page.addInitScript(() => {
      ;(window as unknown as Record<string, unknown>).google_tag_manager = {
        'G-SITE': {},
        'G-OTHER': {},
      }
    })
    await openAttacked(page, {
      svg: true,
      attributes: {
        core: { 'data-reading-speed': '900' },
        gtag: { 'data-measurement-id': 'G-SITE' },
        overlay: { 'data-mode': 'check' },
      },
    })
    // Each file ran from a script inside the SVG.
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll('svg script')].map((script) => script.constructor.name),
      ),
    ).toEqual(Array(4).fill('SVGScriptElement'))
    await expectAllWorking(page)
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
    // Each file's setting on its own, so that a failure names every file.
    expect.soft(config.readingSpeed).toBe(900)
    for (const { params } of await ga4Events(page)) {
      expect.soft(params).toHaveProperty('send_to', ['G-SITE'])
    }
    expect.soft(await overlayMode(page)).toBe('check')
  })

  test('the core does not start by itself with data-start="manual" on its tag inside inline SVG', async ({
    page,
  }) => {
    const trouble = await openAttacked(page, {
      svg: true,
      attributes: { core: { 'data-start': 'manual' } },
    })
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: false })
    expect(trouble.errors).toEqual([])
  })
})

/**
 * The overlay's mode, as it shows: inspect mode, the default, shows the
 * HUD with its sliders, and check mode only a Start button.
 */
const overlayMode = (page: Page) =>
  page.evaluate((key) => {
    const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
    const buttons = [...(root?.querySelectorAll('button') ?? [])].map(
      (button) => button.textContent,
    )
    const sliders = root?.querySelectorAll('input[type="range"]').length ?? 0
    if (sliders && !buttons.includes('Start')) return 'inspect'
    if (!sliders && buttons.includes('Start')) return 'check'
    return 'unknown'
  }, shadowRoots)

/**
 * What the core measured on a page, in a form that survives serialisation.
 * The layout is the same in every run of a page. The times are not quite,
 * for the page's clock runs on in real time between the test's steps.
 */
interface Measured {
  /** The zone, the covered strips, the letters, scroll depth, and each text element's tag, letters and box. */
  readonly layout: unknown
  readonly readingTime: number
  readonly readingRatio: number
  readonly tags: string[]
  readonly covered: readonly unknown[]
  readonly total: number
}

/** What the core measured, read in the page. */
const measuredIn = (page: Page): Promise<Measured> =>
  page.evaluate(() => {
    const { metrics, zone, covered, letters, text } = (
      window as unknown as { KntntEngagementMetrics: { measurer: Measurer } }
    ).KntntEngagementMetrics.measurer.inspect()
    // Read through the prototype: a form's field may be named localName.
    const tag = (node: Element): string => Reflect.get(Element.prototype, 'localName', node)
    const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
    return {
      layout: copy({
        zone,
        covered,
        total: letters.total,
        scrollDepth: metrics.scrollDepth,
        text: text.map((t) => [tag(t.node), t.letters, t.box]),
      }),
      readingTime: metrics.readingTime,
      readingRatio: metrics.readingRatio,
      tags: text.map((t) => tag(t.node)),
      covered: copy(covered),
      total: letters.total,
    }
  })

/**
 * Opens forms.html in a page of its own, reads the article down the window,
 * changes the window's size, and returns what the core measured, with what
 * went wrong in the page.
 *
 * @param fields - Whether every form gets a field named after each of its properties.
 */
async function readForms(
  page: Page,
  { kind, attributes = {} }: FormCase,
  fields: boolean,
): Promise<{ measured: Measured; trouble: Trouble; fields: number }> {
  // A page that hangs fails here, not at the test's own timeout.
  page.setDefaultTimeout(15_000)
  const trouble = collect(page)
  await open(page, 'forms', {
    attributes,
    query: { case: kind, ...(fields ? { fields: 'all' } : {}) },
  })
  await page.clock.runFor(3_000)
  for (const y of [300, 600, 900, 1200, 0]) {
    // Each scroll waits for its event, so that the core has seen it before
    // the clock runs on. The page's frame, in the frame case, scrolls by its
    // prototype's setter, which a field named scrollTop cannot shadow.
    await page.evaluate(
      (y) =>
        new Promise<void>((resolve) => {
          const frame = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
          const form = document.getElementById('page')
          if (form) frame?.set?.call(form, y)
          const target = Math.min(y, document.documentElement.scrollHeight - window.innerHeight)
          if (Math.abs(window.scrollY - target) < 1) return resolve()
          window.addEventListener('scroll', () => resolve(), { once: true })
          window.scrollTo(0, target)
        }),
      y,
    )
    await page.clock.runFor(3_000)
  }
  // The core measures the window's new size when the page hears it. Its
  // zone then ends at 80 % of the new height, or at the bottom where the
  // page cannot scroll further.
  await page.setViewportSize({ width: 900, height: 700 })
  const zoneBottom = async () =>
    ((await measuredIn(page)).layout as { zone: { bottom: number } }).zone.bottom
  await expect.poll(async () => [700 * 0.8, 700].includes(await zoneBottom())).toBe(true)
  await page.clock.runFor(3_000)
  const count = await page.evaluate(() => Number(document.documentElement.dataset.fields ?? 0))
  return { measured: await measuredIn(page), trouble, fields: count }
}

/** A case of forms.html, and the attributes of the core's tag it needs. */
interface FormCase {
  readonly kind: string
  readonly about: string
  readonly attributes?: Record<string, string>
}

const formCases: FormCase[] = [
  { kind: 'around', about: 'the whole page in a form, as ASP.NET Web Forms builds it' },
  { kind: 'clips', about: 'the whole page in a form that clips its content' },
  { kind: 'frame', about: "the whole page in a form that is the page's frame" },
  { kind: 'through', about: 'the whole page in a form that the hit test finds through the text' },
  {
    kind: 'root',
    about: 'the whole page in a form that is the text root',
    attributes: { 'data-root': '#page' },
  },
  {
    kind: 'part',
    about: 'forms in the text, as parts of it and as text of their own',
    attributes: {
      'data-exclude': 'table, nav',
      'data-text': 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, .sign-up',
    },
  },
  { kind: 'over', about: 'a form fixed over the text' },
]

test.describe('a form with a field named after each of its properties', () => {
  // C-3, C-8b, V-2: a form's fields and images shadow its properties, as
  // the document's names do the document's. The core walked up from the
  // text through parentElement and called contains() on each element around
  // it, and called contains() on what the covered-text check hit. A field
  // named parentElement in a form around the text made the walk go round
  // for ever, and the page hung; one named contains made it throw. The
  // fields are named here after every property of a form, as the browser
  // has them, and the core must measure just as it does without them.
  for (const formCase of formCases) {
    test(`${formCase.kind}: ${formCase.about}, measures as without the fields`, async ({
      page,
      context,
    }) => {
      const plain = await readForms(page, formCase, false)
      const named = await readForms(await context.newPage(), formCase, true)
      expect(named.fields).toBeGreaterThan(300)
      for (const { trouble } of [plain, named]) {
        expect(trouble.errors).toEqual([])
        expect(trouble.warnings.filter((warning) => warning.includes('Kntnt'))).toEqual([])
      }
      expect(named.measured.layout).toEqual(plain.measured.layout)
      // Within a second, and the letters read in it.
      expect(Math.abs(named.measured.readingTime - plain.measured.readingTime)).toBeLessThan(1)
      expect(Math.abs(named.measured.readingRatio - plain.measured.readingRatio)).toBeLessThan(0.02)
      // So that no case passes by measuring nothing.
      expect(plain.measured.total).toBeGreaterThan(500)
      expect(plain.measured.readingTime).toBeGreaterThan(5)
      // What each case is about.
      if (formCase.kind === 'part') expect(plain.measured.tags).toContain('form')
      if (formCase.kind === 'over') expect(plain.measured.covered).not.toEqual([])
      if (formCase.kind === 'through') expect(plain.measured.covered).toEqual([])
    })
  }

  // inspect() leaves out text that is no longer on the page, and asks the
  // text whether it is. Text can be a form, whose field named isConnected
  // would answer in its place, so that a removed form stayed listed.
  test('part: inspect() leaves out text that is a form with such fields once it is removed', async ({
    page,
  }) => {
    const trouble = collect(page)
    await open(page, 'forms', {
      attributes: formCases.find(({ kind }) => kind === 'part')?.attributes,
      query: { case: 'part', fields: 'all' },
    })
    await page.clock.runFor(2_000)
    const listed = () =>
      page.evaluate(() => {
        const page = window as unknown as {
          KntntEngagementMetrics: { measurer: Measurer }
          signUp?: Element | null
        }
        page.signUp ??= document.querySelector('.sign-up')
        const { text } = page.KntntEngagementMetrics.measurer.inspect()
        return text.some(({ node }) => node === page.signUp)
      })
    expect(await listed()).toBe(true)
    // Removed through the prototype, for a field named remove shadows the
    // form's own.
    await page.evaluate(() =>
      Reflect.apply(Element.prototype.remove, document.querySelector('.sign-up'), []),
    )
    await page.clock.runFor(1_000)
    expect(await listed()).toBe(false)
    expect(trouble.errors).toEqual([])
    expect(trouble.warnings.filter((warning) => warning.includes('Kntnt'))).toEqual([])
  })

  // The overlay draws each text element's box, which it reads from the
  // element, and a text element can be a form.
  test('part: the overlay draws text that is a form with such fields', async ({ page }) => {
    await recordShadowRoots(page)
    await addScripts(page, [{ src: '/kntnt-engagement-metrics-overlay.min.js' }])
    const trouble = collect(page)
    await open(page, 'forms', {
      attributes: formCases.find(({ kind }) => kind === 'part')?.attributes,
      query: { case: 'part', fields: 'all' },
    })
    await page.clock.runFor(2_000)
    const boxes = await page.evaluate((key) => {
      const [root] = (window as unknown as Record<symbol, ShadowRoot[]>)[Symbol.for(key)] ?? []
      return root?.querySelectorAll('.text').length ?? 0
    }, shadowRoots)
    expect(boxes).toBeGreaterThan(10)
    expect(trouble.errors).toEqual([])
    expect(trouble.warnings.filter((warning) => warning.includes('Kntnt'))).toEqual([])
  })
})

test.describe('an error that the library did not foresee', () => {
  // The library reads the document and the elements through their
  // prototypes, which no name in the page can shadow. Should a browser
  // function fail all the same, as one broken here on purpose, each file
  // catches the error where the browser calls into it, at start, in an
  // event handler, a timer or an observer, and warns about it once. Nothing
  // is thrown into the page.
  test.use({ unexpectedErrors: 'expected' })

  /** The warnings that tell of an unexpected error, by the file's name in them. */
  const unexpected = (trouble: { warnings: string[] }, name: string) =>
    trouble.warnings.filter((warning) => warning.startsWith(`${name}: unexpected error`))

  test('a box that cannot be read throws nothing into the page and warns once', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Element.prototype.getBoundingClientRect = () => {
        throw new Error('no box')
      }
    })
    const trouble = await openAttacked(page)
    await page.clock.runFor(10_500)
    await page.setViewportSize({ width: 900, height: 700 })
    await page.clock.runFor(4_000)
    expect(trouble.errors).toEqual([])
    expect(unexpected(trouble, 'Kntnt Engagement Metrics')).toHaveLength(1)
    expect(unexpected(trouble, 'Kntnt Engagement Metrics overlay')).toHaveLength(1)
  })

  test('a title that cannot be read throws nothing into the page and warns once', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Document.prototype, 'title', {
        configurable: true,
        get() {
          throw new Error('no title')
        },
      })
    })
    const trouble = await openAttacked(page)
    await page.clock.runFor(10_500)
    expect(await core(page)).toMatchObject({ running: true })
    expect(trouble.errors).toEqual([])
    expect(unexpected(trouble, 'Kntnt Engagement Metrics Matomo add-on')).toHaveLength(1)
  })
})
