# Testing strategy

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`.

2.0.0 is written test-first. Every test runs without a human, except the rough check (ADR-0014), which is manual by design.

## Levels

| Level | Scope | Tool | Location |
|---|---|---|---|
| Unit | Pure modules | `bun test` | `packages/*/src/*.test.ts` |
| Component | Wiring that needs a DOM but no layout | `bun test` with jsdom | `packages/*/src/*.test.ts` |
| End-to-end | All IIFE files in Chromium with real layout | Playwright | `tests/e2e/` |
| Budgets | Size and CPU (ADR-0015) | a script and Playwright over CDP | `tests/budget/` |

jsdom has no layout, and 1.x's tests with a mocked `IntersectionObserver` could not catch geometry bugs. **Anything that depends on positions is therefore tested in Playwright, not in jsdom.**

## Unit tests

- **`config`:**
  - defaults;
  - parsing every `data-` attribute (numbers, space-separated lists, booleans, `data-start="manual"`);
  - every invalid value gives one warning and keeps its default, or the current value in `configure()`;
  - milestone lists are sorted and de-duplicated;
  - nothing throws.
- **`letters`:**
  - whitespace is normalised;
  - letters and digits are counted, punctuation and spaces are not;
  - combining marks, emoji and Korean syllable blocks count as one grapheme each;
  - any shortcut gives the same count as the exact count.
- **`zone`:**
  - the band from its top to its bottom share for several window heights and zones;
  - the top edge at `scrollY = 0`, the bottom edge at `maxScroll`, and both on a page that cannot scroll;
  - zone intervals of elements above, inside, across and below the zone;
  - covered strips subtracted;
  - available = zone minus credited.
- **`clock`, through `settle`:**
  - credits top down within and across elements;
  - stops when the available letters run out, even if the budget is larger;
  - never credits a letter twice;
  - credits nothing while not present, while hidden, or before `fastScrollUntil`;
  - the next-event time is the earliest of text running out, a milestone and the covered-text check;
  - with a time jump larger than the available text, only the available text is credited;
  - the reading ratio counts only rendered text on both sides, never exceeds 1 when credited text is hidden, and falls when text opens.
- **`scroll`:**
  - the 2018 averaging: no decision before `scrollAverage`;
  - a speed at or above the threshold sets `fastScrollUntil`, and every later fast sample extends it;
  - a slow scroll never does;
  - the end of a scroll comes from `scrollend` or from the 150 ms fallback.
- **`reporting`:**
  - nothing before the threshold;
  - at the threshold, every milestone already reached is emitted in the specified order;
  - each milestone once per page view;
  - a summary is due only from 1 whole second, and `addedReadingTime` adds up to `floor(readingTime)` over any number of hides;
  - `reset()` re-arms everything;
  - a throwing receiver neither stops the others nor the DOM event.
- **`interval-set`:** merging, clamping, closing slivers left by rounding, and ignoring degenerate input and NaN.
- **Add-ons, `send`:**
  - every report maps to the exact Matomo call or GA4 event of ADR-0010, with the right values and parameters;
  - the regular expressions in ADR-0010 parse every milestone name.
- **Add-ons, `tool`:**
  - **Matomo:** absent; `_paq` array only, not ready; ready, with `Matomo.initialized` and async trackers; a throwing tracker.
  - **GA4:** global `gtag`; data layer only; a renamed data layer; IDs from `google_tag_data`; IDs from `google_tag_manager`; configured IDs; nothing found; a throwing `gtag`.

## Component tests (jsdom)

Only what needs a DOM but no layout:

- the IIFE reads its own script tag's attributes, creates and starts the measurer, sets up the branded namespace, and refuses a second copy;
- an element with `id="KntntEngagementMetrics"` does not stop it;
- `subscribe` and unsubscribe;
- reports reach receivers before the DOM events;
- `stop()` removes every listener (the `AbortController` is aborted, and the observers are disconnected);
- finding the text: the root fallback order, `exclude`, dropping nested matches, an invalid selector giving a warning and no text;
- the timer for the next reading ratio milestone follows the rendered letters when a part opens or closes, and `inspect().letters` counts the same rendered text as the ratio.

## End-to-end tests (Playwright)

Fixtures in `tests/e2e/fixtures/`:

- **`article.html`:** a realistic long article with a fixed header the text slides under, a footer, related links and about 15 paragraphs, list items and headings;
- **`short.html`:** an article that fits in the window;
- **`overlays.html`:** a variant of the article with a cookie banner, a bottom banner and a pop-up that can be opened and closed;
- **`tall.html`:** one paragraph taller than the window;
- **`dynamic.html`:** text appended after load, an accordion, and a fake single-page-app view change that calls `reset()`;
- **`faq.html`:** an FAQ list whose items each hold a question that is shown and an answer that is not, each hidden in its own way, with text under `display: contents`, inside `<noscript>`, `<style>` and `<script>`, and in adverts inside text;
- **`more.html`:** a short story whose rest, a long paragraph, is under `display: none` until "Read more" shows it, and a paragraph folded to height 0 until the page unfolds it. It fits in the window, also with both shown.
- **`clipped.html`:** one case of text clipped by an element's `overflow`, chosen with `?case=`, between a lead and a paragraph after it: a paragraph folded by a container with `max-height: 0`, `height: 0` or a grid row of `0fr`, an answer folded inside a list item, a "Read more" preview of two lines, a paragraph cut to two lines by its own `-webkit-line-clamp` or `max-height`, or by a box two lines high that scrolls on its own, a line clipped only sideways, `overflow: hidden` on an inline element and on one with `display: contents`, a heading that clips its own text at a tight line height, also with its text in a link, and text for screen readers only, as a span in a paragraph and as a paragraph of its own. It fits in the window, also with the case opened.
- **`shell.html`:** a long article, several screens high, in the page's frame that `?case=` names: a box with `height: 100vh; overflow-y: auto` that the text scrolls in while the window stands still, as in an app shell, or a fixed wrapper with `overflow: hidden` whose content the page's script moves up by a transform as far as the window has scrolled, as GSAP's ScrollSmoother does. Inside the frame, a fold with `max-height: 0; overflow: hidden` holds a paragraph that the page can open. Two cases put the text in a box too small to be the frame instead: a fold with `max-height: 0; overflow: auto` around the whole article, and a box two lines high that scrolls on its own around the article's last paragraph, the page's only text. Two more put the article in a "Read more" preview 400 px high, inside it in a wrapper whose `overflow-y` computes to `auto` but which never scrolls: one with `overflow-x: hidden`, one a clearfix with `overflow: auto`.

Time is controlled with Playwright's `page.clock`, so a 300 s milestone takes milliseconds. Assertions use ranges where real timing varies.

| Scenario | Assert |
|---|---|
| Abandoned tab: load the article and do nothing for 10 minutes | Reading time ≤ the zone's letters ÷ reading speed; no reading ratio milestone beyond what one zone holds |
| Reader: scroll a third of the window at a time and pause long enough each time | Reading ratio ≥ 0.85; reading time ≈ letters ÷ speed |
| Fast scroller: scroll to the bottom in 2 s | Reading time < 2 s; scroll depth = 1; no reading time milestone |
| Slow scroller: 20 px/s throughout | The clock keeps running; reading time grows |
| Fixed header | Text under the header is never credited (check `inspect()`) |
| Cookie banner left open over the text | Covered text earns nothing until the banner closes |
| Page that cannot scroll | Zone = whole window; scroll depth = 1 at once; reading ratio can reach 1 |
| Hidden at load | Nothing is credited until the page is visible |
| Tab switch | Hidden time is not credited; a summary is emitted on each hide, and their sum = `floor(readingTime)` |
| Window loses focus, no activity | The clock stops; a scroll in the unfocused window starts it again |
| Tall element | Credit grows line by line while scrolling through it |
| Accordion opened | Its text becomes available |
| FAQ answer not rendered, in each way | It earns nothing; opened, it starts uncredited below its question and is credited, and no more |
| FAQ answer credited, closed, rescanned and opened again | Its credit stays; the clock does not start for it |
| `display: contents`, `<noscript>`, `<style>`, `<script>` and `exclude` inside text | Only the letters that are rendered and not excluded count |
| "Read more" not opened | The reading ratio reaches 1 once the shown text is credited, with every reading ratio milestone |
| "Read more" opened, credited, closed and opened again | The ratio falls when it opens and returns to 1 as it is credited; no milestone twice; closed, the ratio stays 1; opened again, nothing more is credited |
| Paragraph folded to height 0, unfolded, folded and unfolded again | Out of the reading ratio while folded; credited once unfolded; folded again, the ratio stays 1; unfolded again, nothing more is credited |
| Text folded by its container's `overflow`, in each way | It earns nothing; the reading ratio reaches 1 with every milestone; no covered strip lies over the paragraph after it |
| Folded text opened, credited, folded and opened again | Credited once opened; folded again, the ratio stays 1; opened again, nothing more is credited, and the clock does not run for it |
| "Read more" preview, and a paragraph cut by its own `-webkit-line-clamp` or `max-height`, or by a box that scrolls on its own and holds only some of the text | About the letters of the lines shown count, measured letter by letter, and are credited; the text after it is not covered; the preview opened lowers the ratio, which returns to 1 with no milestone twice |
| Text clipped only sideways, and `overflow: hidden` on an inline element or one with `display: contents` | All its letters count |
| Heading that clips its own text with `overflow: hidden` at a tight line height, also with its text in a link | All its letters count |
| Text for screen readers only, as a span in a paragraph | Only the paragraph's visible letters count; the reading ratio reaches 1 |
| Text for screen readers only, as a paragraph of its own | It has no letters and no covered strip; the reading ratio reaches 1 with every reading ratio milestone |
| `overflow: hidden` on `<html>` or `<body>` cut to the window's height | No letters change |
| Overlay in inspect mode on clipped text | A preview is drawn as far as it is shown; folded text is not drawn |
| App shell, idle for 3 minutes | All the text counts; the reading ratio and scroll depth stay below 0.25, with no reading ratio or scroll depth milestone |
| Fold inside the page's frame, in an app shell and in a smooth-scroll wrapper | It counts no letters, and every other text element counts all its letters |
| Smooth-scroll wrapper, read 250 px at a time with pauses | All the text counts from the start; the reading ratio reaches 0.9 and scroll depth 1, with every milestone once |
| Smooth-scroll wrapper scrolled, then measured again as a fold opens and as the window changes height | Each text element's box from `inspect()` is within 1 px of where the page shows it; the opened fold counts in full |
| The page's only text, one long paragraph, in a box two lines high that scrolls on its own | Not the frame: about the letters of the lines shown count; no covered strip; the reading ratio reaches 1 |
| All the text in a fold with `max-height: 0; overflow: auto` | Not the frame: no letters count; no covered strip |
| All the text in a wrapper with `overflow-x: hidden`, and in a clearfix with `overflow: auto`, inside a "Read more" preview | The wrapper never scrolls, so it is not the frame: only the letters in the preview's view count; no covered strip; the reading ratio and scroll depth reach 1 |
| App shell, whose text runs on past the window's bottom from a top at a fraction of a pixel | No covered strip after load or after minutes idle, and no hit test once the text in the window is credited |
| Text added with `data-observe` | New text is found and can be credited; without the attribute it is not |
| Single-page-app view change with `reset()` | A summary for the old view; milestones re-armed for the new one |
| Threshold | No report before 10 s of reading time; at 10 s, `read 10s` and every scroll depth milestone already reached |
| All four IIFE files loaded together, in each order | No error; no globals beyond the namespace; the add-ons receive reports |
| Matomo stub: classic, Tag Manager not ready then ready, absent | Events are pushed only once ready; names and values per ADR-0010 |
| GA4 stub: `gtag`, data layer, GTM-like globals with G- IDs | `send_to` only with IDs on the page or configured; names and parameters per ADR-0010 |
| Overlay in check mode | Only the button is visible; start and stop give the expected values |

**Analytics stubs.** Matomo's tracker is GPL-licensed, so it is not copied into this repository. The stubs reproduce only what the add-ons depend on:

- **Matomo:** `window._paq` as an array and later as an object with `push`, `window.Matomo.initialized` and `Matomo.getAsyncTrackers()`.
- **GA4:** `window.gtag`, `window.dataLayer`, and `window.google_tag_manager` and `window.google_tag_data.tidr.container` in the shape ADR-0011 describes.

## Budgets (ADR-0015)

- **Size:** the gzipped size of `packages/core/dist/kntnt-engagement-metrics.min.js` must be at most 6656 bytes. The goal is 3072.
- **CPU:**
  - **Setup:** Chromium headless shell, `article.html`, real time, no input for 30 s after load.
  - **Measurement:** sum `TaskDuration` from CDP `Performance.getMetrics` at the start and the end.
  - **Requirement:** the difference from the same page without the library must be at most 10 ms. The method is the one from #1.
- **When a budget fails:** until the core has been made faster and smaller (#41), the budgets are goals. The agent finishes and lands the change, and reports the figures on #41. It does not optimise on its own, and does not raise the limit.

## CI

The `check` job runs lint, typecheck, unit and component tests, and the build. The `e2e` job builds all four packages and runs Playwright in Chromium. The `budget` job runs both budgets, and until #41 is done it only warns when one fails. See `docs/ci-and-hooks.md`.
