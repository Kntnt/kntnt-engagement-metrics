# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `CONTRIBUTING.md`, on how to set up the project and contribute a change.
- `SECURITY.md`, on how to report a vulnerability privately and which versions get security fixes, and the threat model in `docs/security.md`.

### Fixed

- A paragraph, list item or other piece of text counts and credits only the letters of its parts that are shown. The hidden answer in a list item no longer earns reading time while only its question is shown, and the content of `<noscript>`, `<style>` and `<script>` no longer counts as letters. When a part opens, it starts uncredited, and a part that has been credited stays credited when it is hidden and shown again.
- `exclude` also leaves out parts inside a piece of text, such as an advert inside a paragraph.
- Text clipped away by an element's `overflow` is left out like text that is not shown, as in an accordion folded with `max-height`, `height` or `grid-template-rows`, or the hidden lines of a "Read more" preview or a teaser cut with `-webkit-line-clamp`. Such text was counted in the reading ratio, which it kept below the higher milestones, and its box lay over the text after it, which was taken to be covered and earned nothing. A folded answer inside a list item, and the hidden lines of a paragraph clipped by itself, earned reading time unseen. Partly clipped text now counts the share of it that is shown, and is credited from the top when more of it opens. The `overflow` of `<body>` and `<html>` is ignored, as is that of an element around all the text that scrolls on its own, its content higher than its box, or is fixed, and is at least half the window high, such as the box an app shell scrolls its text in or the wrapper of a smooth-scroll library like GSAP's ScrollSmoother, so that all their text still counts.
- Text out of sight sideways, beside the window or beside a box around it that clips it, counts only once more than half of it shows, as the slides of a carousel, a panel that slides in from beside the window and text for screen readers moved off the window with `left: -9999px` do. Text above the top of the page, as at `top: -9999px`, no longer counts. Such text could never be credited, and the check for covered text sampled it at its centre clamped into the window, where it found other text and took that to be covered: in a carousel of four slides, the visible slide earned nothing, the reading ratio stopped at 0.255, and the check ran every 3 seconds for as long as the page was shown. A slide or a panel that comes into sight or leaves it without any change in size is noticed the next time the library measures the page, such as when the window is resized, so a carousel counts the slide that showed when the page was last measured. A slide that is read, moved away and brought back keeps its credit. The check for covered text samples the part of the text that shows, where it is when the check runs. A paragraph wider than the window still counts, and text moved aside with `text-indent: -9999px` still counts and is credited, though nobody sees it.
- Text meant for screen readers only, clipped to a box of 1 px as by the usual `sr-only` class, no longer counts. Such text inside a paragraph counted in full and earned reading time unseen, and a heading or paragraph of its own counted but could never be credited, and kept the reading ratio below 1.
- A piece of text with no height, such as a paragraph folded with `height: 0; overflow: hidden`, is left out of the reading ratio until it gets a height, as it already was of scroll depth. It could never be credited, and kept the reading ratio below 1.
- The reading ratio counts only the text that is shown, in both the letters credited and the letters of the text, as scroll depth already did. A closed accordion, the answers in a list of questions or the rest of a story behind "Read more" no longer keep the reading ratio below the higher milestones. The ratio can therefore fall when such text opens, and far if the opened text is long: from 1 to about 0.2 when "Read more" shows the last four fifths of a story. Milestones already reported are not reported again, and a summary may carry a lower reading ratio than the one before it. A visitor who reads only the text above "Read more" has a high reading ratio until the rest is shown.
- Text at the window's bottom edge is no longer taken to be covered when it is not. Where text ran on below the window, a sliver of it thinner than a pixel at the edge could be marked covered, which could keep the reading ratio a hair below 1, and kept the check for covered text running every 3 seconds for as long as the page was shown.
- In an app shell whose header or bottom bar stays in the window, the reading zone ends at the edges of the box the text scrolls in. The text under the bars could not be seen but was in the reading zone, where it was taken to be covered, and once the rest was read, the check for covered text ran every 3 seconds for as long as the page was shown: 3,333 times in an idle app shell's first 5 minutes. That text now earns nothing and is not checked, and an idle page stops checking once the text in the box is read. The zone follows the box when a bar collapses or appears, and moves with it when the window scrolls a box that is not fixed. `inspect()` reports the zone so, and the overlay draws it.
- Text with `pointer-events: none`, on itself or on an element around it, is no longer taken to be covered. The check for covered text asks the browser what is on top of the text, and the browser looks past such text to the element around it, which was taken to be covering it. Such text earned nothing, and the check ran every 3 seconds for as long as the page was shown: a paragraph with `pointer-events: none` held a short page's reading ratio at 0.511, and with `pointer-events: none` on the article nothing was credited at all. Such text is now credited like other text, and a fixed header, a banner or a pop-up over it still covers it. Text under `visibility: hidden` is now credited, as text under `opacity: 0` already was. Text with `pointer-events: none` over a layer that can be clicked, such as a background fixed behind the page, is still taken to be covered. A cover drawn by a pseudo-element of an element around the text, such as `article::after`, is no longer found, because the browser reports it as that element.
- A receiver of reports that stops the measurer during a rescan, as at a milestone that the rescan reaches, no longer leaves the size observer, and with `observe` the watcher of the text root, attached after the page view has ended.
- With `observe`, a change inside the text root while the page is hidden does no work. The core settled the clock at each such change, though it does no work while the page is hidden. Text added meanwhile is still found once the page is shown. Text added just before the page is hidden is also found only once it is shown. In a browser without `scrollend`, such as Safari before 26.2, the timer that ends a scroll found it, and measured the page, in a hidden tab, when the visitor scrolled and left the tab within about 150 ms.
- The reading ratio reaches exactly 1 when all the text is credited, so a reading ratio milestone of 100 is emitted. A rounding error could leave a piece of text credited all but a hair, which could never be credited, and the ratio ended a hair below 1.

### Changed

- Tables, navigation and forms are no longer text by default: `exclude` defaults to `table, nav, form` instead of nothing. A reader looks things up in a table rather than reading every cell, skims a table of contents, and fills in a form. Table cells were already left out, but a paragraph or a list item inside a cell counted, and so did a list in a `nav`. A site's own `exclude` replaces the default, so a site that sets it repeats `table, nav, form` to keep them left out. `exclude` is matched inside the text root, so a form or a table around the whole article, as on ASP.NET Web Forms pages or pages laid out in tables, leaves nothing out. A page without an `article` or a `main` element sets `root`, or such a form or table leaves out all its text.
- `inspect()` reports the letters of the text that is shown, for each piece of text and in total, and in total the credited letters of the same text.
- `inspect()` gives each piece of text its box as measured, cut to the clips around it, and the overlay draws that box, so that a "Read more" preview is drawn as far as it is shown and folded text is not drawn.
- The README is written for three readers: those who read the reports, those who evaluate and install the library, and those who extend or develop it. It also points to the WordPress plugin, and no longer has a guide to migrating from 1.x.
- The core does less work around each check for covered text, which runs every 3 seconds while the visitor reads and at the end of each scroll. A check that finds the same covered text as the one before no longer works out the reading zone and the clock again, and text outside the reading zone skips the zone's arithmetic. On CI, the library takes less of the browser's main thread on an idle page and while the page is read. What the core measures and reports is unchanged.
- The core, the GA4 add-on and the overlay read only the own properties of the settings and options they are given, so settings inherited from a prototype are ignored, without a warning. A preset passed as `Object.create(preset)`, or a class instance whose getters are on its prototype, now loses its settings.
- During a fast scroll, the core checks for covered text once, when the fast scroll is released, instead of at the end of every scroll during it. A script that scrolls step by step ends a scroll at every step, and each was a check of its own. What the core measures and reports is unchanged, because no text is credited during a fast scroll.

### Security

- A `scrollRelease` or `coverageInterval` longer than about 24.8 days, 2^31 ms, no longer makes the core's timer fire every few milliseconds for as long as the page is shown. The core sets its timer at most that far ahead, the longest a browser's timer waits, and sets it again for the rest.
- A list of reading time milestones with more than about 100,000 values no longer makes the core throw errors into the page on every event, nor keeps `stop()` from removing its listeners.
- A milestone list with a hole, such as `[10, , 30]` given to `createMeasurer()` or `configure()`, is invalid, with one warning, and the default or the current list is kept. It was taken as valid, and once the other milestones of its metric were reached, the core reported a milestone without a value, which the Matomo and GA4 add-ons' modules sent as `read undefineds` and `read_undefineds`. A hole is invalid also where a prototype has an item at its index, in a milestone list or in `readingZone`: the item there was taken into the list, as a milestone or an edge of the zone that was never set.
- A `reset()` while the page's fonts load no longer makes the core measure the page an extra time when they have loaded. Each page view that a single-page app ended meanwhile measured the page view running once more, all at once: 50 extra measurements after 50 changes of view.
- `exclude` is matched once each time the text is found, instead of once for each piece of text and each part of it. A slow selector, such as one with `:has()`, made the start, and each rescan, take time that grew with the square of the page's size: 1.8 seconds for an article of 4,000 paragraphs.
- The warnings for a `root` that matches nothing and for an unknown overlay mode name the setting without quoting its value, which could print lines of its own in the console.
- A receiver of reports, Matomo or `gtag` that throws something that cannot be turned into a string, such as a Symbol, is caught as other errors are, and the warning shows what it threw. The warning itself threw into the page, and the reports for the receivers after it, the DOM events and the reports waiting for Matomo were lost.
- `subscribe()` ignores a receiver that is not a function, such as `undefined` from an option a site's script left out, with one warning. Such a receiver made the core throw while it handled the receiver's failure, so the receivers after it and the DOM events got no reports, and the Matomo and GA4 add-ons' script-tag files sent nothing. While a summary was due, `stop()` and `reset()` threw into the page and left the page view running, with its listeners, its timer and the text.
- A receiver of reports that subscribes again while it receives a report, as an integration that renews its registration might, gets each report once. It got the same report again, and one that renewed itself on every report held the page in a loop that never ended, and the report's DOM event was never dispatched. A receiver subscribed during a report gets the next one.
- The core's script-tag file is ASCII only, so it parses on a page in a legacy encoding, such as windows-1252 or Shift_JIS, when it is served without a charset. It failed with a `SyntaxError`, and nothing was measured.
- The core and the overlay take their settings only from their own script tag's attributes and from the fields of the object they are given, never from names added to `Object.prototype` by another script on the page. A value there that is not a string no longer makes the core's script-tag file throw.
- Every options object that the core, the Matomo and GA4 add-ons and the overlay pass to the browser has no prototype, so that a member added to `Object.prototype` by another script on the page changes nothing. A `once` there no longer removes their listeners after the first event. A `localeMatcher` no longer makes the core measure nothing on a page whose text needs it to count letters, such as text with a euro sign or an emoji. `bubbles` and `cancelable` no longer make the core's DOM events bubble or let a listener cancel them. `attributes` or `characterData` no longer make the core, with `observe`, find the text again on every change of an attribute or a text, and `serializable` or `clonable` no longer show the overlay's closed shadow root outside it.
- The GA4 add-on takes the measurement IDs it sends to only from its own script tag's `data-measurement-id`, from the `measurementIds` it is given, and from the globals that Google's tag sets on the page, never from properties that every object inherits from `Object.prototype`. A hole in a list of destinations in Google's globals no longer takes an ID from `Array.prototype` or `Object.prototype` at its index. A hole in the `measurementIds` given to `registerGtag()`, as in `['G-AAA111', , 'G-BBB222']`, makes the option invalid, with one warning, and the add-on sends to the IDs on the page, as without it. The hole put `undefined` in `send_to`, or, where a prototype had an ID at its index, sent to that ID.
- `stop()` lets go of the text, and `inspect()` lists only text that is still in the page's own document tree. A stopped measurer, or one not yet reset after a single-page app removed a view, kept the removed text elements, which the page could then not free, and which a script loaded later could read through `inspect()`. Text moved into another document, as an app may keep a view off the page, or into a shadow root, is left out too, since a script could reach that document or root through it. `getMetrics()` still gives the final metrics after `stop()`.
- The Matomo add-on asks whether Matomo is ready before each event it sends, also of those that waited for it, instead of once for all that waited. A tracker that a script left not ready while it took one event got the rest anyway, pushed to whatever `_paq` was on the page by then. They now wait until Matomo is ready again.
- The Matomo and GA4 add-ons' script-tag files send a report from the core's DOM events only when it has the shape of one of the event's own kind, with whole numbers where a report has them, a finite reading time of at least 0 and shares from 0 to 1, and ignore any other with one warning. A share above 1 no longer reaches GA4 as a percentage above 100, or as an infinite one. The Matomo add-on no longer throws into the page on such an event, and the GA4 add-on no longer sends one without a type as a summary.
- Markup on the page, such as a form or an image named after a property of the document, or a form with a field named after one of the form's own, no longer stops the core, changes its settings, makes it throw errors into the page or makes the page hang. The core reads the document, its own script tag and the elements around the text through the browser's own definitions, which no name in the page can take the place of, so text inside a form, as on ASP.NET Web Forms pages, is measured whatever the form's fields are named. An error that the core did not foresee is caught where the browser calls into it, and warned of once.
- The GA4 add-on reads `data-measurement-id` only from its own script tag. A form or an image named `currentScript` gave it the measurement IDs in its own attribute, so that markup on the page could send the visitors' events to someone else's GA4 property. An error that it did not foresee in its listeners is warned of once, instead of being dropped without a word.
- The Matomo add-on names its events with the page's title also when a form or an image on the page is named `title`. It named them with the element, which Matomo records as "[object HTMLFormElement]". A form named `addEventListener` no longer makes it throw into the page, and an error that it did not foresee is caught in its listeners and warned of once.
- The overlay reads `data-mode` and `data-hotkey` only from its own script tag, which a form or an image named `currentScript` could take the place of. Markup named after a property of the document, or a form among the text with fields named after its own properties, no longer makes it throw into the page, and neither does a sandboxed frame named `KntntEngagementMetrics` on a page without the core.

## [2.0.0] – 2026-12-04

2.0.0 is a rewrite from scratch. Its numbers cannot be compared with those of 1.x, and 1.x is no longer maintained. The README has a guide to migrating from 1.x.

### Changed

- Only text in the reading zone, by default from 10 % to 80 % of the window's height, earns reading time, and each letter earns it once. A visitor who leaves a tab open is credited with at most one zone of text.
- Text is measured in letters, without spaces and punctuation, from paragraphs, list items, headings, quotes and captions in the article. The default reading speed is 1100 letters per minute, the same pace as 1.x's 1380 characters.
- The clock also stops while the window has lost focus and the visitor has not used the page since. Scrolling counts as fast, and stops the clock, from 400 px/s averaged over 200 ms, instead of 200 px/s. The value comes from the rough check, described in the README.
- `scanningRatio` became `scrollDepth`: the share of the text's letters above the lowest point that has been inside the window.
- The core owns the milestones and emits reports: milestones of reading time, reading ratio and scroll depth, each once per page view, and a summary of the added reading time each time the page is hidden. Nothing is reported before 10 seconds of reading time.
- The Matomo and GA4 add-ons send machine-readable names, such as `read 50%` in the category `Reading` in Matomo and `read_50pct` in GA4.
- The script tags are configured with `data-` attributes and start by themselves, without an inline script.
- The core runs no loop and keeps at most one timer, and does nothing while the page is hidden.
- The library supports browsers released in about the last two years. In an older browser it measures nothing and raises no error.
- The add-ons and the overlay require version 2 of the core.

### Added

- Text under a fixed header, a banner or a pop-up earns no reading time, and neither does text in a closed accordion until it opens.
- Reports are dispatched as the DOM events `kntnt-engagement-metrics:milestone` and `kntnt-engagement-metrics:summary`, so a few lines of script can send them to any tool.
- `reset()` for single-page apps, `rescan()` and the `observe` setting for text added later, and `configure()` for changing settings while running.
- The Matomo add-on waits until Matomo has loaded and applied its settings. The GA4 add-on adds `send_to` with the measurement IDs already on the page, so its events reach GA4 under Google Tag Manager.
- The overlay has an inspect mode, which draws the reading zone, covered text and credited text, and a check mode with only a start and stop button.
- The packages are published from GitHub Actions with npm provenance, and each GitHub release carries the four script-tag files and `SRI.txt` with their hashes.
- A table of typical reading speeds per script, with sources, in the README, and a way to estimate a site's own readers' pace from the reports it already collects.

### Removed

- `contentTime`, `readingLength`, `contentLength`, `scanningDepth` and `contentDepth`.
- The settings `tickInterval` and `observerThresholds`, and the add-ons' own thresholds, event names and Matomo custom dimensions.
- `addListener()`, `getElements()` and the `set…()` methods, replaced by `subscribe()`, `inspect()` and `configure()`.
- `KntntEngagementMetrics.start()` and the add-ons' `register()` functions on the global namespace.

## [1.0.1] – 2026-12-03

### Changed

- The Matomo and GA4 add-ons send no scanning event until the visitor has scrolled, so a visit to a short page that fits on the screen can still count as a bounce in Matomo.
- The add-ons accept version 1 of the core package only.
- The CDN snippets in the READMEs load an exact version, and the README recommends self-hosting the files.

### Fixed

- The core, Matomo and GA4 script-tag bundles no longer leak their internal names as page globals, so they load together as the README shows, and next to scripts such as jQuery.
- The scanning ratio no longer counts content below the screen as seen when the page loads, and it reaches 1 on a page whose content fits on the screen, so measurement stops there once the content is read. It is now the share of the content, from the top of the first measured element to the bottom of the last, that has been on screen. `scanningDepth`, `contentDepth` and the value of Matomo scanning events measure that same extent, so they are not comparable with 1.0.0.
- The measurement loop runs five times a second instead of on every frame, and uses about a tenth of the CPU on an idle page.
- A page opened in a background tab no longer counts reading time before it is first shown.
- Invalid configuration values now log a warning and fall back to the defaults, instead of firing every reading event at once, giving `NaN` ratios or throwing.
- The add-on packages ship their TypeScript declarations.

### Security

- The overlay no longer inserts the configured toggle key as HTML.
