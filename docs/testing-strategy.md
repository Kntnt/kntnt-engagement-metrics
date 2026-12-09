# Testing strategy

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`.

2.0.0 is written test-first. Every test runs without a human, except the rough check (ADR-0014), which is manual by design.

## Levels

| Level | Scope | Tool | Location |
|---|---|---|---|
| Unit | Pure modules, and the test tooling's | `bun test` | `packages/*/src/*.test.ts`, `tests/*/*.test.ts` |
| Component | Wiring that needs a DOM but no layout | `bun test` with jsdom | `packages/*/src/*.test.ts` |
| End-to-end | All IIFE files in Chromium with real layout | Playwright | `tests/e2e/` |
| Budgets | Size and CPU (ADR-0015) | a script and Playwright over CDP | `tests/budget/` |

`bun run typecheck` type-checks the tests too, with `tsconfig.test.json`, which gives them Bun's types: the packages' `*.test.ts`, `tests/` and `test-preload.ts`. Bun runs TypeScript without checking its types, so a test could otherwise drift from the types it uses and still pass (#60).

jsdom has no layout, and 1.x's tests with a mocked `IntersectionObserver` could not catch geometry bugs. **Anything that depends on positions is therefore tested in Playwright, not in jsdom.**

## Unit tests

- **`config`:**
  - defaults;
  - parsing every `data-` attribute (numbers, space-separated lists, booleans, `data-start="manual"`);
  - every invalid value gives one warning and keeps its default, or the current value in `configure()`, also a `coverageInterval` below 1000 and a `readingSpeed` below 1, as `9e-323` in a `data-` attribute;
  - a milestone list with a hole is invalid, and each item of a list is read once, so that the list kept is the list checked;
  - a milestone list or a reading zone with a hole is invalid also where its own prototype, `Array.prototype` or `Object.prototype` has an item at the hole's index;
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
  - cut to the page's frame: an app shell's frame between bars, a fixed frame as the page scrolls, a frame that moves with the page, a frame scrolled out of the window, and no frame;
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
  - text above or below the zone has nothing available, without the zone's interval arithmetic, and only the text in the zone is credited and sets the next event;
  - the reading ratio counts only rendered text on both sides, never exceeds 1 when credited text is hidden, and falls when text opens.
- **`scroll`:**
  - the 2018 averaging: no decision before `scrollAverage`;
  - a speed at or above the threshold sets `fastScrollUntil`, and every later fast sample extends it;
  - a slow scroll never does;
  - the end of a scroll comes from `scrollend` or from the 150 ms fallback;
  - the end of a scroll checks for covered text at once, except while a fast scroll stops the clock, when it leaves the check for the release, which every later fast sample moves.
- **`reporting`:**
  - nothing before the threshold;
  - at the threshold, every milestone already reached is emitted in the specified order;
  - each milestone once per page view;
  - a summary is due only from 1 whole second, and `addedReadingTime` adds up to `floor(readingTime)` over any number of hides;
  - `reset()` re-arms everything;
  - a throwing receiver neither stops the others nor the DOM event;
  - a receiver that is not a function, such as `undefined` or a Symbol, is ignored with one warning, and neither stops the others, nor the DOM event, nor `stop()` and `reset()` while a summary is due;
  - each report reaches each receiver registered when it is emitted once, also one that subscribes again during it; a receiver subscribed during a report gets the next one, and one unsubscribed during it is skipped.
- **`interval-set`:** merging, clamping, closing slivers left by rounding, and ignoring degenerate input and NaN.
- **`sight`:**
  - a box is in sight when more than half of its width shows inside the window and the boxes around it that clip it sideways, or when it is wider than its space and fills more than half of it, or when it has no width;
  - it is not in sight when it lies above the top of the page, or where the page has a frame, above the top of the frame's content, which lies above the frame by as far as it is scrolled, and moves with the page also for a fixed frame.
- **`coverage`:** the points lie down the centre of the part of each box that shows inside the window and inside the boxes that clip it sideways, read when the check runs; a box that no longer shows gives no strip and no hit test; only the boxes of text in the zone are read; a hit on the text, on something inside it or on an element around it is visible, and a hit on anything else, or on nothing, is covered; two checks find the same strips only when every strip is the same, to the last bit, so that a check that finds the same strips as the one before settles nothing more.
- **Add-ons, `send`:**
  - every report maps to the exact Matomo call or GA4 event of ADR-0010, with the right values and parameters;
  - the regular expressions in ADR-0010 parse every milestone name.
- **Add-ons, `tool`:**
  - **Matomo:** absent; `_paq` array only, not ready; ready, with `Matomo.initialized` and async trackers; a throwing tracker; a tracker that is not ready once it has taken a command, which gets none of the rest of the queue until it is ready again; one that sends a report back on each push and is ready again by the next, which gets no more pushes than waited when the flush began; the core's end event, on which what waits is sent if Matomo is ready and dropped with one warning if not, in both entry points.
  - **GA4:** global `gtag`; data layer only; a renamed data layer; IDs from `google_tag_data`; IDs from `google_tag_manager`; configured IDs, sent only to those the page has loaded, held while it has loaded none of them, and dropped with one warning when the page view ends, never sent without `send_to`; the core's end event, on which what waits is sent if the page has loaded one of the IDs and dropped with one warning if not, in both entry points; configured IDs with a hole, whether or not a prototype fills it, which are ignored with one warning; nothing found; a throwing `gtag`; no ID from `Array.prototype` or `Object.prototype` at a hole in a list of destinations.
- **The CPU budget's table** (`tests/budget/table.ts`, `tests/budget/print.ts`):
  - the median of an odd and of an even number of runs;
  - a row's difference is that of its two medians, and it holds its scenario's time limit and ceilings;
  - the limits loosened for a machine other than CI's runners: the time limit and the ceilings of hit tests and style recalculations multiplied by the factor, and the other ceilings as they are;
  - the rows in the scenarios' order, whatever order they come in, with each count and its ceiling, and a limit or a ceiling that is exceeded marked;
  - each count is the median of the counting runs, and the table prints it, whole unless it is the median of an even number of runs;
  - what a row exceeds: nothing when each figure is at most its bound, and otherwise each limit and ceiling exceeded, with its figure;
  - the median of three runs: per scenario, the median of the differences and of each count, and each run's difference, also when a run lacks the scenario, and its table;
  - the scenarios that have no row;
  - the printout fails, and says why below the table, when a scenario has no row or exceeds a limit or a ceiling.
- **The workflows** (`tests/workflows/`), read with Bun's YAML parser (`docs/security.md`, *CI and release*). A job whose output is published or deployed is one that holds `id-token: write`, `contents: write` or `pages: write`, by its own permissions, the workflow's, or none set at all, and every job it needs (`workflow.ts`).
  - **Caches** (`caches.test.ts`): such a job sets `cache-mode: none`, and has no step that can restore a cache: `setup-bun` without `no-cache: true`, `setup-node` with its package-manager cache on, or `actions/cache`. A job that calls another workflow keeps that workflow's caches;
  - **Install scripts** (`install-scripts.test.ts`): such a job installs the dependencies only with `--ignore-scripts`;
  - **Pins** (`pins.test.ts`): a container image is named by its digest; no step uses an action that runs an image named by tag; a step that downloads with `curl` or `wget` checks a SHA-256; Node is installed by its exact version, also when the workflow's `env` holds it; a job whose output is published or deployed installs Bun not with `setup-bun` but by a download checked against a well-formed SHA-256, at the version in `.bun-version`; osv-scanner and Scorecard still run;
  - **The release** (`release.test.ts`): which of `release.yml`'s jobs each kind of run starts, read with `expression.ts`. A published release, or a run by hand on a tag with the dry run off, starts the `publish` job alone of the jobs that can publish. A run by hand is a dry run by default, and a dry run holds no token that can publish. The dry run's token can only read, it publishes nothing, and its steps are the `publish` job's but for its publish. Only the `publish` job holds an id-token, in the `release` environment, and only it asks for `attestations: write`. It compares the packages with npm's before it publishes or attaches anything, and attests every file it attaches, with the action pinned to a SHA, before it attaches them. CI runs before both. The `version` job checks the tag, and, after a checkout of the whole history, that the tagged commit is on `main`, in every run but a dry run;
  - **The expressions** (`expression.test.ts`): context paths, also with a hyphen; `!` before `==`, `==` before `&&`, and `&&` before `||`; strings compared and prefixes tested without regard to case; `cancelled()` read as in a run that is not cancelled; anything else throws;
  - **CodeQL** (`codeql.test.ts`): it leaves out `legacy/`, and scans the packages and the tests;
  - **Dependabot** (`dependabot.test.ts`): it proposes a version only 7 days after its release, for every ecosystem, and updates the actions and Bun's dependencies at the root once a week, each in one grouped pull request.
- **The release's scripts** (`.github/scripts/`), each run against fakes:
  - **`compare-with-npm.sh`** (`tests/workflows/compare-with-npm.test.ts`), against a fake npm and a fake curl for npm's registry: it passes when no version is on npm yet, and when npm's packages hold the files this run packs, byte for byte, with npm's provenance of `release.yml` at the release's tag, also when npm's manifest differs only in what npm writes itself, such as a deprecation. It fails, naming the file, when the script-tag file, the ESM entry or the manifest differs, when npm's tarball lacks a file this run packs or holds one it does not, when npm cannot say whether it has the version, as in an outage, and when its tarball cannot be fetched. It fails, naming the field, when npm's own manifest has other dependencies, peer dependencies, scripts, bins, C libraries (`libc`), bundled dependencies under their other spelling (`bundledDependencies`), `gypfile` or manual pages than the tarball's. It fails, saying why, when the version has no provenance, as one published by hand, when npm's registry cannot give it or gives none it can read, and when it names another repository, workflow or ref, another package or version, or other bytes than npm's tarball. It lists the versions it found on npm, and `release.yml`'s publish step, run against the same fake, publishes the others, core first, skips those alone without asking npm again, and fails, publishing nothing, without the list;
  - **`on-main.sh`** (`tests/workflows/on-main.test.ts`), in a throwaway repository: it passes for the commit at the tip of `origin/main` and one before it, also from `GITHUB_SHA`, and fails, saying why, for a commit beside it, without `origin/main`, and for a commit that is not in the checkout;
  - **`sri.sh`** (`tests/workflows/sri.test.ts`): it writes each file's name and its SHA-384 in base64, checked against the hash of "abc" in FIPS 180-2, and fails, writing nothing, when hashing fails or a digest is not 64 characters of base64. `release.yml` writes `SRI.txt` with it;
  - **`security-findings.sh`** (`tests/workflows/security-findings.test.ts`): a high or critical finding is an error that fails the job with `SECURITY_FINDINGS` at `fail`, and a warning with `warn`; a finding of a lower grade is a warning and never fails it; zizmor's findings are graded by its own severity; the high and critical findings come first; a message is kept to one line and escaped as a workflow command needs; the summary lists the lower findings apart, and shows each place, rule and message as text in a cell of its own, also when it holds Markdown, HTML, backticks, `|` or a backslash.
- **The dependencies** (`tests/dependencies/`): `bunfig.toml` installs no version published less than 7 days ago, exempts no package from it, and pins what `bun add` adds to an exact version; every `bunx` in the Git hooks, the scripts and the workflows says `--no-install`; `bun.lock` holds only versions of undici and source-map-js that have none of their known advisories.
- **The Git hooks** (`tests/hooks/`), in a throwaway repository with a stub of lefthook: `.githooks/install.sh` points Git at `.githooks` from the main checkout, leaves the configuration that a linked worktree shares alone, removes the hooks that `lefthook install` wrote and keeps others, and does nothing outside a Git checkout; the root's `prepare` script runs it; each hook runs the lefthook of the checkout that commits or pushes, with `--no-auto-install` and the arguments Git gives it, and stops without it, saying to run `bun install`.
- **The documents** (`tests/docs/`): no file calls push protection a gate that cannot be skipped; `docs/ci-and-hooks.md` lists the security settings on GitHub that the repository's files rely on; every `gh attestation verify` that checks a file names `release.yml` with `--signer-workflow` and the release's tag with `--source-ref`, and is part of a check in a code block, which `docs/ci-and-hooks.md` shows. Each check runs as a reader runs it, on a release's files and its `SRI.txt` as `sri.sh` writes it, with a fake gh that finds attestations by a file's SHA-256 and never by its name, as the real one does. It accepts each file under its own name, and rejects a genuine file of the release under another file's name, also with an `SRI.txt` that the release did not attest, made to list the file under that name.
- **The READMEs' CDN snippets** (`tests/e2e/snippets.ts`):
  - a code block is found whether it is fenced with backticks or tildes, has words after its language, or is indented in a list;
  - a script tag is a CDN tag when its `src` names another host than the site's, also without `integrity`, and an HTML parser reads it as a browser does, in capitals and with any quotes;
  - a CDN tag loads an exact version from unpkg or jsDelivr, with `crossorigin="anonymous"` and one well-formed SHA-384 hash, which a placeholder such as `sha384-…` is not: Chromium runs a script with a hash it cannot parse as if it had none;
  - a file has the same hash on both CDNs, and no other file has it. The test cannot hash the released files, because the build changes after the release that the README pins.
- **The built files** (`tests/build/ascii.test.ts`): each package's script-tag file and ESM entry, built as its build script builds them, hold ASCII only, so that a file served without a charset parses on a page in any encoding.

## Component tests (jsdom)

Only what needs a DOM but no layout:

- the IIFE reads its own script tag's attributes, creates and starts the measurer, sets up the branded namespace, and refuses a second copy;
- an element with `id="KntntEngagementMetrics"` does not stop it;
- `subscribe` and unsubscribe;
- reports reach receivers before the DOM events;
- `stop()` removes every listener (the `AbortController` is aborted, and the observers are disconnected);
- `stop()` and `reset()` dispatch the end event last, after the summary, once per page view and only when one was running, also when a receiver of the summary calls `stop()` or `reset()`; when a receiver of the summary or of a milestone calls `stop()` or `reset()`, the end comes before the call returns, after the report has reached every receiver and listener; when a listener of the summary or of a milestone does, the end comes before the call returns, and the listeners after it never hear the report; no milestone of the ended page view is emitted after it; it reaches no receiver, and neither bubbles nor can be cancelled, also with `bubbles` and `cancelable` on `Object.prototype`;
- no intersection observer is created and no transition is listened for: text moved into sight without any change in size counts from the next measurement, such as when the window is resized;
- finding the text: the root fallback order, `exclude` and its default, which leaves out tables, navigation and forms with the text in them, matched only inside the root, so that neither the root nor a form or a table around it leaves anything out, dropping nested matches, an invalid selector giving a warning and no text;
- the timer for the next reading ratio milestone follows the rendered letters when a part opens or closes, and `inspect().letters` counts the same rendered text as the ratio;
- a rescan starts new text uncredited, also with `letters`, `credited` or `waiting` on `Object.prototype`;
- `inspect()` leaves out text removed from the page, and text moved into another document or into a shadow root, where it is still connected;
- after a covered-text check that finds the same strips, which settles nothing more, the text is credited as before;
- a scroll that ends during a fast scroll checks for covered text only when the fast scroll is released, also when something else stops the clock by then, and not while the page is hidden; the periodic checks count from the release;
- a first load's `pageshow` measures the geometry again, because the page's own `load` listeners, which run before it, may have moved or clipped text without changing any size;
- the size observer's report measures nothing when every size in it is the one the latest measurement read, as after `observe()`, at start, after a rescan, and once a page that started hidden is shown; it measures when a size changed since the measurement, also before the first report, and when text that had no box gets one;
- a change in size measures the geometry at once when the latest measurement is 200 ms old or more, and otherwise once, 200 ms after it, from the timer, with every change in between; a size that changes every frame is measured at most once every 200 ms; only the first change in a wait settles; `resize`, `load`, `pageshow` and showing the page measure at once and end a wait; a measurement that waits runs before a covered-text check; while the page is hidden it sets no timer, and showing the page measures;
- the add-ons' script-tag files send only a `detail` with the shape of a report of its event's kind, and the values they checked, each read once; they ignore any other `detail` with one warning, such as a string, a fraction, a symbol or a number that is not finite where a report has whole numbers, an unknown metric, a share's milestone above 100, a share outside 0–1 or a negative reading time, or a getter that throws, and throw nothing into the page;

## End-to-end tests (Playwright)

Fixtures in `tests/e2e/fixtures/`:

- **`article.html`:** a realistic long article with a fixed header the text slides under, a footer, related links and about 15 paragraphs, list items and headings;
- **`short.html`:** an article that fits in the window;
- **`overlays.html`:** a variant of the article with a cookie banner, a bottom banner and a pop-up that can be opened and closed;
- **`tall.html`:** one paragraph taller than the window;
- **`dynamic.html`:** text appended after load, an accordion, and a fake single-page-app view change that calls `reset()`;
- **`faq.html`:** an FAQ list whose items each hold a question that is shown and an answer that is not, each hidden in its own way, with text under `display: contents`, inside `<noscript>`, `<style>` and `<script>`, and in adverts inside text;
- **`more.html`:** a short story whose rest, a long paragraph, is under `display: none` until "Read more" shows it, and a paragraph folded to height 0 until the page unfolds it. It fits in the window, also with both shown.
- **`clipped.html`:** one case of text clipped by an element's `overflow`, chosen with `?case=`, between a lead and a paragraph after it: a paragraph folded by a container with `max-height: 0`, `height: 0` or a grid row of `0fr`, an answer folded inside a list item, a "Read more" preview of two lines, a paragraph cut to two lines by its own `-webkit-line-clamp` or `max-height`, or by a box two lines high that scrolls on its own, a line that does not wrap cut short by its own clip with an ellipsis or with `text-overflow: clip`, by a box around it, or by a heading cut with an ellipsis around its link, such a line in a box that scrolls on its own sideways, and one in italics in a box as wide as the line, a paragraph that wraps holding an address that runs past its edge, `overflow: hidden` on an inline element and on one with `display: contents`, a heading that clips its own text at a tight line height, also with its text in a link, and text for screen readers only, as a span in a paragraph and as a paragraph of its own. Other cases move text out of sight: a heading at `left: -9999px`, `right: -9999px` or `top: -9999px`, one whose text is moved aside by `text-indent: -9999px`, a span at `left: -9999px` in a paragraph, a paragraph wider than the window, and a panel fixed to the window's right edge that waits beside it until a transform slides it in. It fits in the window, also with the case opened.
- **`shell.html`:** a long article, several screens high, in the page's frame that `?case=` names: a box with `height: 100vh; overflow-y: auto` that the text scrolls in while the window stands still, as in an app shell, or a fixed wrapper with `overflow: hidden` whose content the page's script moves up by a transform as far as the window has scrolled, as GSAP's ScrollSmoother does. Inside the frame, a fold with `max-height: 0; overflow: hidden` holds a paragraph that the page can open. Two cases put the text in a box too small to be the frame instead: a fold with `max-height: 0; overflow: auto` around the whole article, and a box two lines high that scrolls on its own around the article's last paragraph, the page's only text. Two more put the article in a "Read more" preview 400 px high, inside it in a wrapper whose `overflow-y` computes to `auto` but which never scrolls: one with `overflow-x: hidden`, one a clearfix with `overflow: auto`.
- **`carousel.html`:** a short article with a carousel of four slides between its lead and its last paragraph, each slide a picture with a caption. It fits in the window. `?case=` picks the carousel: slides moved by a transform inside `overflow: hidden` (the default), a carousel that scrolls sideways with scroll snapping, one as wide as the window with padded slides, or one whose slides are three quarters of its width, so that a third of the next slide shows. The slides change by themselves every `?autoplay=` ms, 3000 by default, 0 for never, and each change takes `?transition=` ms, 500 by default, 0 for at once. `window.show(index)` moves to a slide, and where a transform moves the slides, a fraction moves that share of the way.
- **`app-shell.html`:** a long article, several screens high, in an app shell: the window does not scroll, and the article scrolls in the page's frame, a box between a header 60 px high and a bottom bar 56 px high, both inside the window. `?case=no-bar` leaves out the bottom bar, `?case=scrolling-window` lets the window scroll, with the frame 80 % of its height and a footer below it, and `?case=above` puts a heading at `top: -9999px` before the title, above the top of the frame's content. `window.bar(show)` collapses the bottom bar or shows it again, which resizes the frame but not the text.
- **`pointer-events.html`:** a short article with a title, a lead and a last paragraph of 80 letters each, and between them a paragraph of 160 letters. `?case=` picks what the hit test skips: `pointer-events: none` on the paragraph (`text`) or on the article (`article`), `visibility: hidden` on the paragraph (`hidden`), or `pointer-events: none` on the paragraph below a fixed header, with room below the article to scroll it under the header (`header`). It fits in the window, except with the header.
- **`forms.html`:** an article with forms around it, in it or over it, as `?case=` names. In five cases the page's script puts the whole page in one form, as ASP.NET Web Forms builds it: a form as it is (`around`), one that clips its content (`clips`), one that is the page's frame (`frame`), one that the hit test finds through text under `pointer-events: none` (`through`), and one that is the text root (`root`). `part` puts forms in the text: one in a list item under `display: contents`, one that clips its own text, and one that is text of its own. `over` fixes a form over the article. With `?fields=all`, every form gets a hidden field named after each property of a form, read from the browser's prototypes.
- **`huge.html`:** an article built while the page is parsed, so that its text is in place before the script tags with `defer` run: `?n=` paragraphs, 1000 by default, each split into `?spans=` spans, each a part of its text, and wrapped in `?depth=` divs, each an element around it.
- **`strict.html`:** `article.html` with its styles in `strict.css`, a file of their own, so that the page keeps a strict Content Security Policy itself, without `'unsafe-inline'`.

Time is controlled with Playwright's `page.clock`, so a 300 s milestone takes milliseconds. Assertions use ranges where real timing varies.

| Scenario | Assert |
|---|---|
| Abandoned tab: load the article and do nothing for 10 minutes | Reading time ≤ the zone's letters ÷ reading speed; no reading ratio milestone beyond what one zone holds |
| Reader: scroll a third of the window at a time and pause long enough each time | Reading ratio ≥ 0.85; reading time ≈ letters ÷ speed |
| Fast scroller: scroll to the bottom in 2 s | Reading time < 2 s; scroll depth = 1; no reading time milestone |
| Fast scroller, each step a scroll that the browser ends | No hit test until the fast scroll is released; the release checks |
| Slow scroller: 20 px/s throughout | The clock keeps running; reading time grows |
| Fixed header | Text under the header is never credited (check `inspect()`) |
| Cookie banner left open over the text | Covered text earns nothing until the banner closes |
| Text with `pointer-events: none`, on a paragraph and on the article | No covered strip; every text element is credited in full; the reading ratio reaches 1 with every reading ratio milestone; once the text is credited, 2 idle minutes make no hit test |
| A paragraph with `pointer-events: none` under a fixed header | The strip under the header is covered and is not credited while the header is there; the rest of the paragraph is credited |
| A paragraph under `visibility: hidden` | No covered strip; it is credited |
| Page that cannot scroll | Zone = whole window; scroll depth = 1 at once; reading ratio can reach 1 |
| Hidden at load | Nothing is credited until the page is visible |
| Tab switch | Hidden time is not credited; a summary is emitted on each hide, and their sum = `floor(readingTime)` |
| Window loses focus, no activity | The clock stops; a scroll in the unfocused window starts it again |
| Tall element | Credit grows line by line while scrolling through it |
| Accordion opened | Its text becomes available |
| `article.html`, idle for 1 s after load | The geometry is not measured again (#58) |
| A paragraph whose height animates for ever | The geometry is measured, but at most once every 200 ms |
| A fold that animates open with `max-height` | All its letters count within 200 ms of its last change in size, with at most one measurement per 200 ms |
| FAQ answer not rendered, in each way | It earns nothing; opened, it starts uncredited below its question and is credited, and no more |
| FAQ answer credited, closed, rescanned and opened again | Its credit stays; the clock does not start for it |
| `display: contents`, `<noscript>`, `<style>`, `<script>` and `exclude` inside text | Only the letters that are rendered and not excluded count |
| "Read more" not opened | The reading ratio reaches 1 once the shown text is credited, with every reading ratio milestone |
| "Read more" opened, credited, closed and opened again | The ratio falls when it opens and returns to 1 as it is credited; no milestone twice; closed, the ratio stays 1; opened again, nothing more is credited |
| Paragraph folded to height 0, unfolded, folded and unfolded again | Out of the reading ratio while folded; credited once unfolded; folded again, the ratio stays 1; unfolded again, nothing more is credited |
| Text folded by its container's `overflow`, in each way | It earns nothing; the reading ratio reaches 1 with every milestone; no covered strip lies over the paragraph after it |
| Folded text opened, credited, folded and opened again | Credited once opened; folded again, the ratio stays 1; opened again, nothing more is credited, and the clock does not run for it |
| "Read more" preview, and a paragraph cut by its own `-webkit-line-clamp` or `max-height`, or by a box that scrolls on its own and holds only some of the text | About the letters of the lines shown count, measured letter by letter, and are credited; the text after it is not covered; the preview opened lowers the ratio, which returns to 1 with no milestone twice |
| A line that does not wrap, cut short by its own clip with an ellipsis or with `text-overflow: clip`, by a box around it, by a heading cut with an ellipsis around its link, or in a box that scrolls on its own sideways; a paragraph that wraps with `overflow: hidden`, holding an address wider than its box; and a line in italics that does not wrap but fits its box | All its letters count and are credited; no covered strip |
| `overflow: hidden` on an inline element or one with `display: contents` | All its letters count |
| Heading that clips its own text with `overflow: hidden` at a tight line height, also with its text in a link | All its letters count |
| Text for screen readers only, as a span in a paragraph | Only the paragraph's visible letters count; the reading ratio reaches 1 |
| Text for screen readers only, as a paragraph of its own | It has no letters and no covered strip; the reading ratio reaches 1 with every reading ratio milestone |
| A heading at `left: -9999px`, `right: -9999px` or `top: -9999px` | It has no letters and no covered strip; the paragraph it lies over is credited in full; the reading ratio reaches 1 with every reading ratio milestone; once the text is credited, 2 idle minutes make no hit test |
| A span at `left: -9999px` in a paragraph | It adds no letters |
| A heading whose text is moved aside by `text-indent: -9999px` | It counts and is credited, as before, and covers nothing |
| A paragraph wider than the window | All its letters count |
| A fixed panel that slides in from beside the window | No letters while 40 % of it is in, also when measured again; with 60 % in, none until the next measurement, then counted and credited, with no covered strip |
| Carousel narrower than the window, scroll-snap carousel and carousel as wide as the window | Only the shown slide counts, and is credited, with no covered strip and no hit test once it is; with more than half of the next slide in, nothing changes until the next measurement, when the next slide counts and the shown one stops; moved back and measured again, nothing more is credited and the clock does not run |
| Carousel that shows a third of the next slide | That slide does not count |
| Carousel that changes its slides by itself, with a transition of 500 ms | No measurement; the first slide still counts |
| `article.html` scrolled to the bottom and back | The geometry is not measured |
| `overflow: hidden` on `<html>` or `<body>` cut to the window's height | No letters change |
| `article.html` with `overflow-x: hidden` on `<html>`, on `<body>` or on both, or with `overflow-y: scroll` on `<html>` | No frame: at the top the zone is as without them; two screens down it is the usual band, the clock runs, and the text there is credited |
| `article.html` scrolled in `<body>`, with the window locked | No frame: all the text counts and the zone is the whole window; idle, only the text in the window is credited, and the text that scrolling inside `<body>` brings in earns nothing until the next measurement |
| Overlay in inspect mode on clipped text | A preview is drawn as far as it is shown; folded text is not drawn |
| App shell, idle for 3 minutes | All the text counts; the reading ratio and scroll depth stay below 0.25, with no reading ratio or scroll depth milestone |
| Fold inside the page's frame, in an app shell and in a smooth-scroll wrapper | It counts no letters, and every other text element counts all its letters |
| Smooth-scroll wrapper, read 250 px at a time with pauses | All the text counts from the start; the reading ratio reaches 0.9 and scroll depth 1, with every milestone once |
| Smooth-scroll wrapper scrolled, then measured again as a fold opens and as the window changes height | Each text element's box from `inspect()` is within 1 px of where the page shows it; the opened fold counts in full |
| The page's only text, one long paragraph, in a box two lines high that scrolls on its own | Not the frame: about the letters of the lines shown count; no covered strip; the reading ratio reaches 1 |
| All the text in a fold with `max-height: 0; overflow: auto` | Not the frame: no letters count; no covered strip |
| All the text in a wrapper with `overflow-x: hidden`, and in a clearfix with `overflow: auto`, inside a "Read more" preview | The wrapper never scrolls, so it is not the frame: only the letters in the preview's view count; no covered strip; the reading ratio and scroll depth reach 1 |
| App shell, whose text runs on past the window's bottom from a top at a fraction of a pixel | No covered strip after load or after minutes idle, and no hit test once the text in the window is credited |
| App shell with a header 60 px high and a bottom bar 56 px high inside the window | The zone is the frame's box; no covered strip; the text under the bars, also text scrolled under the header, earns nothing; once the text in the frame is credited, 2 idle minutes make no hit test |
| App shell, its frame scrolled to each whole pixel from 0 to 200 and measured again | No covered strip at the frame's bottom edge, where a strip thinner than a pixel lies above the bottom bar |
| App shell whose bottom bar collapses after load, and shows again | The zone reaches the frame's new bottom edge, and the text the bar hid is credited; shown again, the bar ends the zone again |
| App shell whose article the page moves into a new frame | The former frame's changes in size measure nothing; the new frame's are followed; a text root that was the frame is still observed |
| Frame that is not fixed, in a window that scrolls | The zone moves with the frame as the window scrolls, without a new measurement |
| App shell with a heading at `top: -9999px`, above the top of the frame's content | The heading has no letters and no covered strip; the rest counts, and idling credits it, as without the heading |
| App shell with that heading, its frame scrolled 2000 px down and measured again | The text scrolled up above the window's top still counts all its letters; the heading still has none |
| Text added with `data-observe` | New text is found and can be credited; without the attribute it is not |
| Text added with `data-observe` just before the visitor scrolls and hides the page, in a browser without `scrollend` | Nothing is measured while the page is hidden, though the timer ends the scroll after the rescan is due; shown again, the text is found |
| Single-page-app view change with `reset()` | A summary for the old view; milestones re-armed for the new one |
| `reset()` five times while the page's fonts load | When they have loaded, only the page view running measures the geometry, once |
| Matomo absent on a single-page app's first view, and ready only after `reset()` | None of the first view's reports, nor its title, reaches Matomo; one warning |
| The same, where the site's own receiver of the summary or of a milestone, or its listener of the summary added before the add-on's, calls `stop()` | None of the first view's reports, nor its title, reaches Matomo; one warning |
| The same, where the site's own receiver of a milestone, or its listener of the milestones added before the add-on's, calls `reset()`, shows the next view and makes Matomo ready before it returns | None of the first view's reports reaches Matomo, neither with its title nor with the next view's; one warning |
| Threshold | No report before 10 s of reading time; at 10 s, `read 10s` and every scroll depth milestone already reached |
| All four IIFE files loaded together, in each order | No error; no globals beyond the namespace; the add-ons receive reports |
| Matomo stub: classic, Tag Manager not ready then ready, absent | Events are pushed only once ready; names and values per ADR-0010 |
| GA4 stub: `gtag`, data layer, GTM-like globals with G- IDs | `send_to` only with IDs on the page, and of configured IDs only those the page has loaded; reports for a configured ID that is not loaded wait until it is; names and parameters per ADR-0010 |
| Overlay in check mode | Only the button is visible; start and stop give the expected values |
| A `data-scroll-release` or `data-coverage-interval` of 3e9 ms, longer than a browser's timer waits | No timer after a fast scroll, nor while covered text waits |
| A release and an interval of a day | Few timers are set |
| A list of 200,000 reading time milestones | Nothing is thrown into the page |
| Every attribute of every file a megabyte long | Each of the core's is invalid, with one warning each; the defaults hold, and every file works |
| An invalid value in each of the core's attributes, such as a word, `NaN`, `1e400` or a selector that does not parse | Each warns once and keeps its default |
| Markup and script in every attribute of every file | Nothing runs and nothing is added; the defaults hold, and every file works |
| Nested `:has()` in each selector | Invalid, with one warning each |
| `gtag`, the data layer, Google's globals, `_paq` or `Matomo` that throw an error, a symbol or an object whose `toString` throws, proxies that throw on every trap, a tool that calls itself or sends a report back without end, and one that calls back into the measurer | Nothing is thrown into the page; the core measures on and the other add-on sends on, but for a Matomo that stops and starts the measurer whenever the add-on asks for its trackers, which ends each report's page view before the GA4 add-on's listener hears the report, so that it hears none; at most one warning |
| A receiver that throws a symbol | The other reports, the DOM events and the measurement go on |
| `huge.html`, four times larger: more paragraphs, more parts in each, more elements around each | The start, a settle and a re-measurement each take at most eight times as long. These tests, `attack-huge.spec.ts`, run after all the others, one at a time, because the load of the others slows the larger page more (#61) |
| `huge.html` with 10,000 paragraphs | The start and a re-measurement each take at most six of the page's own layouts, and a settle at most 2 ms |
| A slow `exclude` selector with `:has()`, on `huge.html` four times larger | The start takes at most eight times as long |
| A page view that reads, scrolls, opens the overlay, rescans, resets and leaves for another page | No network request; nothing stored |
| `strict.html` under a strict Content Security Policy with Trusted Types, with the overlay in inspect mode and in check mode | No violation and no error; every file does all it does |
| Settings, measurement IDs and the overlay's mode on `Object.prototype` | Each is taken from the script tags and the analytics tools only |
| The members of the browser's options dictionaries on `Object.prototype`, with text that only `Intl.Segmenter` counts | The library reads, reports and listens as without them; the core's DOM events neither bubble nor can be cancelled; the overlay's closed shadow root is neither serialized nor cloned with its host |
| The members of `MutationObserverInit` on `Object.prototype`, with `data-observe` | A changed attribute or text finds no text again |
| `once: true` on `Object.prototype` | Every listener stays |
| Enumerable methods on the prototypes, a `then` on `Object.prototype`, and methods and setters wrapped as instrumentation wraps them | Nothing changes; the `then` is never read by the library |
| An element in the place of each global that the library reads on `window`, and a frame, an embed or an object named `KntntEngagementMetrics` | No error; the core measures and the add-ons send as without the markup |
| A form named after a property of the document, each on its own, and one for every property on one page | No error; the core measures and the add-ons send as without the forms; Matomo's events are named with the page's title; `reset()` dispatches the end event once |
| `registerMatomo()` from the ESM entry beside a form named `addEventListener` | It throws nothing, and Matomo gets the reports, also the summary at `reset()` |
| A form, an image, an embed or an object named `currentScript`, with `data-` attributes | Each file takes its settings only from its own tag: no measurement ID for GA4, and the core's settings and the overlay's mode as without the markup |
| Each file's tag as a script inside inline SVG | Each file takes its settings from it, `data-start="manual"` included, as from an HTML script tag |
| An element with the id `onscrollend`, in a browser without `scrollend` | The end of a scroll still checks for covered text |
| `forms.html` in each case, with and without a field named after each property of a form | The same geometry, about the same reading time and reading ratio, no error and no warning; a form over the text covers it |
| A form that is text, with a field named after each property of a form, removed from the page | `inspect()` leaves it out |
| A form named `visibilityState`, with `data-observe` | Text added while the page shows is found |
| A form or an image named `URL`, with the overlay in check mode, started and stopped | No error; the result is offered, with the page's address without its query |
| A form named `contains`, and text removed from the page | `inspect()` leaves the text out |
| A form named `body` over a `<body>` that scrolls on its own, and one named `documentElement` as well over `<html>` with `overflow-x: hidden` | Neither is the page's frame: the zone is the window's usual band |
| A browser function made to throw on purpose, for a box and for the title | Nothing is thrown into the page; each file warns once |

The attack scenarios (`attack-*.spec.ts`) load all four script-tag files on the fixture, `article.html` unless they say otherwise, in place of its own tag, with Matomo and GA4 stubbed, as `tests/e2e/attack.ts` sets them up. They check what `docs/security.md` requires: the library throws nothing into the page, holds no timer or main thread for long, and keeps its promises to the host page. Every end-to-end spec imports `test` from `tests/e2e/test.ts`, which fails a test whose page warns of an error that a guard caught, unless the test expects one. A guard keeps such an error out of the page and only warns of it, so the test would otherwise pass over a fault of the library's own.

**Analytics stubs.** Matomo's tracker is GPL-licensed, so it is not copied into this repository. The stubs reproduce only what the add-ons depend on:

- **Matomo:** `window._paq` as an array and later as an object with `push`, `window.Matomo.initialized` and `Matomo.getAsyncTrackers()`.
- **GA4:** `window.gtag`, `window.dataLayer`, and `window.google_tag_manager` and `window.google_tag_data.tidr.container` in the shape ADR-0011 describes.

## Budgets (ADR-0015)

- **Size:** the gzipped size of `packages/core/dist/kntnt-engagement-metrics.min.js` must be at most 8192 bytes.
- **CPU:** the main-thread task time of a page with the library, less that of the same page with the core's script-tag file served empty, in six scenarios, and the work behind it.
  - **Measurement:** Chromium headless shell, real time, a window of 1024 × 768 and a new browser context for each run, on CI on Ubuntu 26.04. Task time is the sum of `TaskDuration` from CDP `Performance.getMetrics`, read at the start and the end of the scenario's span. The method is the one from #1.
  - **Scenarios,** each with its limit on CI (see *Limits and ceilings*):

    | Scenario | Page | Span | Limit (ms) |
    |---|---|---|---:|
    | Load | `article.html` | From navigation until 2 s after `load`: finding the text, counting letters, the geometry measured at load and the first covered-text check. | 16 |
    | Idle | `article.html` | 30 s with no input, after load. | 11 |
    | Reading | `article.html` | After load, down a third of the window at a time to the bottom, with a pause of 3 s after each step. Each step is a jump, so the clock runs throughout. | 8 |
    | Fast scrolling | `article.html` | After load, to the bottom and back, about 2 s each way with a step every frame, and 1 s after. | 36 |
    | Carousel | `carousel.html` | 30 s with no input, after load, while the slides change by themselves every 3 s. | 9 |
    | App shell | `app-shell.html`, with a reading speed of 20,000 | 30 s with no input, from 8 s after load. At that speed the text in the window is credited in about 3 s, so the span starts on a page with nothing left to read. | 3 |

  - **Runs:** each scenario runs several times, alternating without and with the library, one browser at a time: five times each way for load and fast scrolling, which are short, and three for the others. A median of each way is less noisy than one run, which varies by several milliseconds.
  - **Counts:** time is noisy, so each scenario also counts the work behind it, over the same span, in one more run with the library. That run counts instead of being timed, because counting costs time of its own. The counts hardly depend on how busy the machine is, so an agent can steer by them while it works (#41):
    - **geometry measurements,** counted as the core's reads of the document's scroll height, which each measurement makes once, as the e2e tests count them;
    - **hit tests,** the core's calls of `document.elementFromPoint`;
    - **computed-style reads,** the core's calls of `getComputedStyle`;
    - **layouts and style recalculations,** `LayoutCount` and `RecalcStyleCount` from CDP `Performance.getMetrics`. These are the page's, so they include its own, such as the style recalculations of the carousel's transitions.

    The core is not changed for counting. An init script wraps the browser's functions before the core loads, and counts a call only when the core's script-tag file is in its stack, so the page's and the scenario's own calls do not count. In 16 CI runs of the same core on Ubuntu 26.04, at `ed9454b`, most counts were the same in every run. Reading's hit tests were 126, and 146 in one run, when one more covered-text check fell in its span. Fast scrolling's were 326 to 353, and the carousel's page recalculated style 50 to 56 times. On Ubuntu 24.04, with earlier cores, reading's hit tests reached 139 to 152 in four of 16 runs, and fast scrolling twice measured the geometry once, with 24 and 26 computed-style reads, where the other runs measured none.
  - **Checks:** every run checks that the library runs in the run with it and is absent in the run without it. In the runs with it, app shell also checks that the text in the window was credited before the span, and reading that the clock still runs at its end.
  - **Limits and ceilings:** every scenario has a limit on its difference and a ceiling on each count, kept with the scenario in `tests/budget/cpu.spec.ts`. They come from the medians of 16 CI runs at `ed9454b`, on Ubuntu 26.04, where the `budget-cpu` jobs run (#62). #47 set them from three runs, and 16 give steadier medians:
    - **the limit** is twice the median difference, rounded up to a whole millisecond. Twice the median absorbs the noise seen on CI, where one run of a core could take twice as long as another, and still catches a real regression, such as the carousel's 45 ms with #38;
    - **each ceiling** is the median count plus the largest of 10 %, rounded up, and a margin of its own:
      - **hit tests:** 1, or the most that the count rose above its median in those 16 runs, if that is more. Reading's rose 20 above its 126, to 146, and fast scrolling's 1 above its 352. The others never varied. The ceilings are therefore 26 for load, 253 for idle, 146 for reading, 388 for fast scrolling, 84 for the carousel and 1 for the app shell;
      - **geometry measurements, layouts and style recalculations:** 1. The carousel's style recalculations get 10 % instead, from 54 to 60;
      - **computed-style reads:** 30, because each ceiling on geometry measurements admits one more measurement, and one measurement makes 24 computed-style reads on the article.

    A figure may reach its limit or ceiling, and fails the scenario when it is over it. The counts catch more work long before the noisy time does. A change that is meant to make the core do more work needs new limits or ceilings, set by the same rule and decided by the maintainer.
  - **Outside CI,** every time limit, and the ceilings of hit tests and style recalculations, are twice as high. They were set on CI's Linux runners, which `GITHUB_ACTIONS` tells, and apply as they are only there. Another machine's timers, frames and processor differ, and so do the time and the counts that timers and frames decide. On the maintainer's Mac, the core at `6b67651` made the same geometry measurements, computed-style reads and layouts as on CI, but reading made 168 to 229 hit tests against 126 to 152 on CI, idle 207 against 230, and fast scrolling 299 to 329 against 326 to 355. The carousel's page recalculated style 74 to 79 times against 60 to 66, and idle took 9.9 and 10.8 ms in two runs against 5.3. The article's first font, Georgia, is missing on Linux, but it is not why: set in Times New Roman, which lays out alike on both, the article gave the Mac about the same counts. CI's bounds would fail an unchanged core on the Mac in every run. Twice them hold it, and one and a half would not hold reading's 229 hit tests. The ceilings of geometry measurements, computed-style reads and layouts apply as they are everywhere, because the Mac makes as many as CI. Doubled, they would let a core pass that measures the geometry twice as often, as 10 times at load against 5, and the doubled time limit can miss such a core: it missed one that measured the geometry on every scroll event, whose fast scrolling took 89.0 ms against the doubled limit of 92 then, and only the counts caught it (#47). The core at `ed9454b` holds the doubled bounds on the Mac as well: reading made 207 hit tests against 292, and took 6.5 ms against 16. The scenarios are the same everywhere, and the table says when the bounds are loosened. A local pass is therefore a first check: CI's run judges the change.
  - **The table:** `bun run budget:cpu` prints one row per scenario: the median milliseconds with the library and without it, the difference of the two medians, the limit, the number of runs each way, and each count with its ceiling after a slash. A limit or a ceiling that is exceeded is marked. Each scenario's figures are also in its test's annotations. `--grep` picks scenarios by name, as in `--grep " (load|idle)$"`.
  - **The median of three runs:** one run's difference varies by several milliseconds between two runs of the same core, on CI as on a Mac, so an agent judges how a change moves the figures by the median of three runs of the budget on CI. `bun tests/budget/cpu-median.ts <run> <run> <run>` prints one table of them: per scenario, the median of the three differences, each run's difference, the limit, and the median of each count with its ceiling. Below it, it names each limit and ceiling that a median exceeds. Each `<run>` is one run's rows: a file that `CPU_RESULTS` named, or a directory of a CI run's artifacts (`docs/ci-and-hooks.md`).
  - **Run time:** run one after another, the scenarios take about 16 minutes, of which the counting runs take about 2. CI shares them out over four machines (`docs/ci-and-hooks.md`).
- **When a budget fails:** both budgets are requirements. A core over the size limit fails `bun run budget:size`, and a scenario over its limit, or a count over its ceiling, fails its test. On CI either fails its job and the `budget` job, which stops `main` and a release. The agent stops and raises it with the maintainer, with the figures. It does not optimise on its own, and does not raise a limit or a ceiling.

## CI

The `check` job runs lint, typecheck, unit and component tests, and the build. The `e2e` job builds all four packages and runs Playwright in Chromium. The `budget-size` job runs the size budget, four `budget-cpu` jobs share the CPU budget's scenarios, and the `budget` job prints their table. CI can also be started by hand on any branch, so that the budget can be measured before a change lands. A failing budget stops CI. See `docs/ci-and-hooks.md`.
