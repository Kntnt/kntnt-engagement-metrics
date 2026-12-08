# Algorithm specification

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`, and the decisions and their reasons are in `docs/adr/`. Public names and defaults are in `docs/api-contracts.md`.

An agent should be able to implement the core from this document alone.

## Goal

Estimate how long a visitor spent reading the page's text, and how much of it, without ever counting more than the text the visitor could have read (ADR-0002). Report this as milestones and summaries (ADR-0009).

Three rules carry the model:

1. Only text in the **reading zone** can earn reading time.
2. Every **letter** is credited at most once, at the **reading speed**.
3. The **clock** runs only while the visitor is **present**, is not making a **fast scroll**, and has uncredited text in the zone.

## Units and coordinates

- **Time:** milliseconds internally, from `performance.now()`. Reading time is reported in seconds.
- **Document coordinates:** pixels from the top of the document. Element positions are cached in them.
- **Window coordinates:** pixels from the top of the window. The zone and covered strips are kept in them.
- **Conversion:** `documentY = windowY + scrollY`.
- **Window height:** `window.innerHeight`, read again whenever the window changes size. On phones it changes when the address bar shows or hides.
- **Horizontal scrolling:** ignored.

## Start

`start()` runs once the document has been parsed. Its steps:

1. **Find the text root.** It is `config.root` if set. Otherwise it is the first `article`, else the first `main`, else `body`. A `root` selector that matches nothing falls back to `body` and logs a warning.
2. **Find the text:** `root.querySelectorAll(config.text)`, then:
   - drop elements that match `config.exclude` or lie inside an element that does, inside the text root: the element, or one between it and the root, is among the matches of `root.querySelectorAll(exclude)`, which hold neither the root nor what lies around it. `exclude` is matched once each time the text is found, not for each element and part, so that a slow selector, as with `:has()`, costs no more on a long page than once. Like `text`, `exclude` is matched inside the root, so a form or a table around it, as when ASP.NET Web Forms puts the whole page in a form, leaves nothing out, and neither does the root itself, which a site may have pointed at a form (ADR-0016);
   - **drop nested matches:** keep only the outermost of elements that contain one another, so that no letter counts twice. A `<p>` inside a matched `<li>` is dropped, and the `<li>` counts its letters.
   - **find each element's parts:** the elements inside it, itself included, that hold some of its text directly. Drop parts that match `config.exclude` or lie inside an element that does, as for whole elements, so that an advert inside a paragraph is not measured (ADR-0016).
   - keep elements whose height is 0, or whose letters are none of them rendered, such as closed accordions or slides out of sight (see *Geometry*). They simply never overlap the zone until they open or come into sight. The size observer (below) notices when they open, and the next measurement when they come into sight.

   Every `querySelectorAll`, `closest` and `matches` call is wrapped in `try`/`catch`. An invalid selector logs one warning and leaves the list empty.
3. **Count the letters** of each part once (see *Counting letters*). Elements whose parts have 0 letters in all, rendered or not, are dropped. An element whose letters all match `config.exclude` is therefore not text.
4. **If no text is left,** log one warning, set `stoppedBy` to `no-text`, register nothing, and report nothing.
5. **Measure the geometry** (see *Geometry*).
6. **Register listeners,** all through one `AbortController`, all `passive` where the option applies:
   - on `window`: `scroll`, `scrollend` (where supported), `resize`, `focus`, `blur`, `pagehide`, `pageshow`, `load`;
   - on `document`: `visibilitychange`, plus the activity events under *Presence*.
7. **Observe sizes:** a `ResizeObserver` on `document.documentElement`, on the text root, on each text element and on the page's frame, if it has one (see *Geometry*). The frame observed is the one found at the latest measurement. When the frame changes, the former frame is no longer observed, unless it is the text root: it holds none of the text, and each change in its size would measure all of it for nothing. If `config.observe` is set, also a `MutationObserver` on the text root (see *Text added later*).
8. **Set the state.** The page is visible if `document.visibilityState === 'visible'`. The window has focus if `document.hasFocus()`. A page opened in a background tab therefore starts hidden.
9. **Check for covered text** (see *Covered text*), then **settle and schedule** (see *The clock*).

`stop()` settles, emits a summary if one is due (see *Reporting*), aborts the controller, disconnects the observers and clears the timer. Then, after any receiver of the summary has run, it lets go of the text elements and the page's frame, so that the page can free them once it removes them, as a single-page app removes a view. The metrics stay as of the last settle. Last, if a page view was running, it dispatches the end event (see *Reporting*). `reset()` is `stop()` followed by `start()` with all state cleared.

## Counting letters

- **Text:** the text that each part of an element holds directly, with each run of whitespace replaced by one space. An element's letters are the letters of its rendered parts that no clip cuts away (see *Geometry*). The parts are counted once, when the text is found, so that showing or hiding one never counts letters again.
- **Unit:** one letter per grapheme cluster that begins with a letter or a digit, from `Intl.Segmenter` with `granularity: 'grapheme'`, tested with `/^[\p{L}\p{N}]/u`. Spaces and punctuation are not counted (ADR-0004).
- **Shortcut:** a cheaper count is allowed when it gives the same result. An example is counting `[\p{L}\p{N}]` code points when the text contains no combining marks and no characters outside the Basic Multilingual Plane. It must be tested against the exact count.
- **Spread:** within an element, letters are assumed to be spread evenly over its height. A share *s* of the element's height therefore holds *s × letters* letters.

## Geometry

For every text element the core caches, in one batch of `getBoundingClientRect()` reads:

- `top`: the top of its box cut to the clips around it (see *Clipped text*) + `scrollY`, in document coordinates;
- `height`: the height of the same cut box;
- `clips`: the elements around it that clip it sideways, inside which the covered-text check finds the part of its box that shows (see *Covered text*);
- `letters`: the letters of its rendered parts that are in sight and that no clip cuts away, in whole letters (ADR-0016).

**Rendered parts.** Text is not rendered when it has no box or its content is skipped: under `display: none` or `hidden`, in a closed `<details>`, under `content-visibility: hidden` or `hidden="until-found"`, and inside `<noscript>`, `<style>` and `<script>`. Text under `visibility: hidden` or `opacity: 0` counts as rendered. A part's text is rendered when:

1. the part, or else its nearest ancestor that does not have `display: contents`, gives `checkVisibility()` true. An element with `display: contents` gives false, but its text is rendered in its parent's box;
2. that element is not under `content-visibility: hidden` itself. In Chromium, `hidden="until-found"` is `content-visibility: hidden`. Such an element gives `checkVisibility()` true, but its content is skipped, also the text directly in it;
3. that element is not a closed `<details>`, whose content is skipped except its `<summary>`.

`checkVisibility()` already gives false for an element without a box, for `<noscript>`, `<style>` and `<script>`, and for an element inside skipped content.

**Text out of sight.** Text that is out of sight sideways, or above the top of the page, counts as not rendered (ADR-0016). Whether it is in sight is decided at each measurement, so text that comes into sight or leaves it without any change in size is noticed only at the next one (see below). A text element's box, and the box in which a part's text is rendered, are each looked at in the same batch:

- **Out of sight sideways** is a box of which no more than half of its width lies inside the window and inside every box around it that clips it sideways (see *Clipped text*), as do the slides of a carousel that are not shown, a panel that waits beside the window to slide in, and text for screen readers only moved off the window with `position: absolute; left: -9999px`. More than half counts a slide in full or not at all, because the letters of text that wraps, as a slide's do, are spread over its height only: the edge of the next slide that a carousel shows does not count, while a slide that a visitor stops halfway may be credited in full. A box wider than the space it is shown in, the window or a narrower box around it that clips it sideways, is in sight when it fills more than half of that space, so a paragraph wider than the window counts. A box with no width has nothing to cut, and counts.
- **Above the top of the page** is a box whose bottom is at or above the top of the document, `rect.bottom + scrollY ≤ 0`, as at `top: -9999px`. The window can never be scrolled to it. Where the page has a frame, text scrolled up in the frame lies above the top of the document, though the frame can scroll back to it, so the top of the frame's content takes the place of the document's: the top of the frame's box less its `scrollTop`, cached with the box (see below). Text above it, such as a heading at `top: -9999px` in an app shell, can never be scrolled into the frame, and is not rendered. A fixed frame's content is taken to move with the page, as a smooth-scroll wrapper moves it and as the text's positions are taken to, so the top of its content in the window, where it lies while the window is not scrolled, is also its top in the document.
- **A text element out of sight** has no rendered letters, and its parts are not looked at. **A part out of sight**, such as a span moved off the window inside a paragraph that is in sight, adds no letters, and the element keeps its other letters. An element left without letters is cached with height 0, as below.

**Clipped text.** Text that an element's `overflow` clips away cannot be seen, and counts as not rendered (ADR-0016). Accordions and "Read more" previews folded with `max-height`, `height` or `grid-template-rows` clip their text this way, and so do teasers cut with `-webkit-line-clamp`. Rendered letters, wherever this document speaks of them, are thus those that the clips leave.

- **An element clips** its content to its padding box: from top to bottom when its computed `overflow-y` is not `visible`, and sideways when its `overflow-x` is not. `overflow-x: hidden` alone makes `overflow-y` compute to `auto`, so such an element clips from top to bottom too, usually without cutting anything. A clip from top to bottom cuts the text, as below. A clip sideways cuts nothing, but text of which it leaves no more than half is out of sight (see *Text out of sight*). An element with `display: inline` or `display: contents` clips nothing, because `overflow` does not apply to it.
- **`<body>` and `<html>`:** their `overflow` is ignored. It usually applies to the window, as when a page locks scrolling under a dialog. The window itself clips sideways.
- **The page's frame:** the innermost element around all the text that scrolls on its own, with `overflow-y: auto` or `scroll` and content higher than its box (`scrollHeight > clientHeight`), or is fixed (`position: fixed`), and whose `clientHeight` is at least half the window's height, as the box an app shell scrolls its text in, or the wrapper of a smooth-scroll library. `<body>` and `<html>` themselves are never the frame: a frame stands in for the window, and their `overflow` usually applies to the window itself. `overflow-x: hidden` on either, common to keep a page from scrolling sideways, makes `overflow-y` compute to `auto`, and `<html>`, taken for the frame, would end the reading zone at the bottom of the document's first screen. Like `<body>` and `<html>`, the frame and every element around it clip nothing, neither from top to bottom nor sideways, while folds inside it still clip. A frame stands in for the window, so it is about as high as the window, less a header or a footer outside it. A smaller box around all the text, such as a fold with `max-height: 0; overflow: auto` or a small box that scrolls on its own around a page's only paragraph, is not the frame, and clips like any other: left out, its text would count unseen and its box lie over the page, where the covered-text check would mark it covered. Nor is a wrapper whose `overflow-y` computes to `auto` but which never scrolls, because nothing limits its height, as under `overflow-x: hidden` alone or a clearfix's `overflow: auto`. Taken for the frame, it would turn off a fold around it, such as a "Read more" preview around the whole article. Cut to its view, only the text in view at the latest measurement would count, because the core follows only the window's scroll. No text follows the frame, so its clip cannot leave a box over the text after it. But the frame clips nothing, so its text's boxes run on past it, and where it is shorter than the window, under a header or a bar inside the window. The reading zone therefore ends at the frame's edges (see *The reading zone*). Only the elements from the one around both the first and the last text upwards hold all the text, so only their styles are read.
- **The cut box.** A text element's box is cut to the clips of the elements around it, and its cached `top` and `height` are those of the part that is left. The zone, the covered-text check and scroll depth thus see only what can be seen. A box clipped away entirely has no height, and with it no rendered letters.
- **A part's rendered share.** A part's letters count times the share of its text's height that no clip cuts away: neither its own clip, its text element's nor those of the elements around them. Its text's height is that of its box. When the part clips its own content and the content runs past the box, as under the part's own `-webkit-line-clamp` or `max-height`, its text's height is that of its content, its scroll height, from the top of its padding box as it is scrolled. Its own clip cuts it only then, so that the borders of a part whose text fits cut nothing. A clip that cuts away less than half a line, less than half the font size of the part's text, cuts nothing, unless it cuts away all of it. With a tight line height the glyphs run past the line box, and Chromium counts them in the scroll height and makes an inline box taller than its line, so a heading or a card title that clips its own text with `overflow: hidden` would otherwise lose letters to its own glyphs. A hidden line is about a font size high, and that overhang is less than half of it. A part that does not clip is measured by its box, also when something in it, such as a float, runs on below it. Letters are spread evenly over the text's height, as everywhere in the model. An element's rendered letters are the sum over its parts, rounded to whole letters. A share that moves by a fraction of a pixel between measurements then seldom changes them, and with them where the element's credit is placed (see *Credit when letters change*).
- **A line that does not wrap** and is cut short sideways, as with `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` or Tailwind's `truncate`, counts all its letters, also those after the ellipsis (ADR-0016). The error is one line per case. The line's box, like any other, is out of sight when no more than half of it shows (see *Text out of sight*).
- **A box that scrolls on its own** (`overflow-y: auto` or `scroll`) and holds only some of the text cuts its text to the box as it is scrolled when the geometry is measured. Scrolling inside the box is not followed. This is accepted.
- **Text for screen readers only.** The usual class that hides text from the eye but not from screen readers, such as Tailwind's `sr-only`, clips it with `overflow: hidden` to a box of 1 px, and so clips its text away. A cut box at most 1 px high has no rendered letters, and neither has a part whose text is shown over at most 1 px where an element clips it: one around it, or the part itself when its text does not fit. A part that small that nothing clips counts in full. The metrics model a sighted reader (ADR-0002, ADR-0003), and text shown over a single pixel cannot be read. Text for screen readers only that is moved off the window instead is out of sight (see *Text out of sight*), unless only its text is moved, as with `text-indent: -9999px` (see *Edge cases*).

An element whose cut box is at most 1 px high has no rendered letters either (ADR-0016). Text folded to nothing, as under `height: 0; overflow: hidden`, or clipped to the box of 1 px of text for screen readers only, cannot be seen. With no height it is never in the zone, and the covered-text check cannot hit a box of 1 px, so it marks the box covered. Either way it could never be credited and would hold the reading ratio below 1.

An element without rendered letters is cached with height 0, whether the element itself is not rendered or only its parts are not. In Chromium text that is not rendered may still have a box, which overlaps the text after it. Without this rule it could earn credit while unseen, and the covered-text check would find the visible text on top of it and mark that strip covered for all text.

**Credit when letters change.** When an element's rendered letters change, the letters it has credited stay credited and are placed at the top of the element, and the part that opened starts uncredited. If the element now has fewer rendered letters than it has credited, it is credited in full, and the rest of its credit waits until its part is shown again. So a part that is hidden and shown again keeps its credit, and no letter is credited twice. A part that opens above text already credited gets the credit on the wrong lines, though in the right amount. No element is credited with more letters than it has, rendered or not.

> Example: an `<li>` holds a question of 21 letters, credited `[[0, 1]]`, and an answer of 516 letters under `display: none`. When the answer opens, the element has 537 letters and its credit is `[[0, 21/537]]`. If all 537 are credited and the answer is closed, the element has 21 letters, credited `[[0, 1]]`, and 516 credited letters wait. When it opens again, all 537 are credited, and the clock does not run for it.

It also caches `maxScroll = document.documentElement.scrollHeight − innerHeight`, floored at 0, and, where the page has a frame, the frame's box: the part of the window in which the frame shows its content, its padding box less a scrollbar along its bottom, from `rect.top + clientTop` to that plus `clientHeight`, and the top of its content, that top less `scrollTop` (see *Text out of sight*). A fixed frame (`position: fixed`) keeps its place in the window as the page scrolls, so its box is cached in window coordinates. Any other frame moves with the page, like its text, so its box is cached in document coordinates, and follows `scrollY` between measurements.

Last, it keeps the size of the border box of each element the size observer watches, the document, the text root, each text element and the frame, as `getBoundingClientRect()` gives it, so that a report of the same size measures nothing (see below).

The batch runs:

- at start;
- when the `ResizeObserver` reports a change on the document, the root, any text element or the page's frame. A bar that appears or collapses resizes the frame but not the text. A report is a change only when an element's border box, as the report gives it, differs from the size the latest measurement kept. The observer reports each element that has a box once after it begins to watch it, whether its size changed or not, and in Chromium 159 that report came after the measurements at load and measured all the text once more 200 ms later (#58). A size that changed after the measurement still differs, also when it changed before that first report, and so does the first size of text that had no box, such as a closed accordion that opens. Under a transform, which `getBoundingClientRect()` includes and the report leaves out, and in a vertical writing mode, where the report's sizes are crossed, the sizes never match, and every report is a change. The batch runs at once, unless the latest measurement is less than 200 ms old: then it waits until 200 ms after it (see *Changes in size*, below);
- on the window's `resize`;
- on `load`;
- when `document.fonts.ready` resolves, in the page view that asked for it only. While fonts load it is one promise, so each page view that a `reset()` ended meanwhile would otherwise measure the one running once more;
- when the page is shown again after it was hidden;
- on `pageshow`: when the page is restored from the back/forward cache, and on a first load, where it comes after every `load` listener, the page's own included, which may clip or move text without changing any size.

**Changes in size** are measured at most once every 200 ms. An element whose size animates, such as a fold opened with a `max-height` transition or a widget that grows and shrinks for ever, makes the size observer report a change every frame, and each measurement reads the layout of all the text. Measured every frame, an article of 300 paragraphs with one such paragraph took 0.8 s of the main thread every 10 s. So:

- a change at least 200 ms after the latest measurement is measured at once, as a fold opened at once is;
- a change sooner than that waits until 200 ms after the latest measurement, and one measurement takes every change in the wait. The single timer runs it (see *Scheduling*), and so does a covered-text check that comes first, which would otherwise hit-test the text where it was;
- only the first change in a wait settles, to set the timer: the others do no work, so that a size that changes every frame does not settle every frame;
- the window's `resize`, `load`, `document.fonts.ready`, `pageshow` and showing the page measure at once, as before, and a measurement that waits is then not needed.

200 ms is the default of `scrollAverage`. Until the measurement, the time is credited to the text as it was laid out at the latest one: a fold that opens counts too few of its letters, and the text below it is credited for up to 200 ms at positions it has left, about 4 letters at the default reading speed. That is the size of the error a slow scroll already accepts (see *The clock*), and it is accepted.

The batch comes after a settle, so that the time until then is credited to the text as it was laid out, and the settle after it credits nothing more. A part is thus found to open or close when its text element, the root or the document changes size, as they do when a fold opens or closes. A part shown or hidden without such a change, as when two tab panels of the same height swap, is noticed only at the next measurement, such as when the window changes size. This is an accepted limit (ADR-0016).

**Text that comes into sight** or leaves it changes no size, as when a fixed panel or a carousel's track is moved by a transform, a scroll-snap carousel is scrolled sideways, or an element is moved from `left: -9999px` into the window. It too is noticed only at the next measurement, such as when the window changes size: a carousel counts the slide that showed at the latest measurement, and a slide shown later counts from the next one. Nobody reads a carousel, which holds little text, so it is treated much like a picture (ADR-0016). Whether text is in sight is still checked in the batch: otherwise the hidden slides would count, and the covered-text check would mark visible text at their height as covered.

These are the only layout reads outside the covered-text check. The computed styles that tell rendered parts apart, and the clips, are read in the same batch. Nothing else reads layout: not the scroll handler, not the timer except to run a batch that waits or a check, not the observers' callbacks except through the batch, and not `getMetrics()`.

## The reading zone

In window coordinates, with window height `H` and `config.readingZone` as `[top, bottom]`, shares of the window's height:

```
zoneTop    = H × top
zoneBottom = H × bottom
if scrollY ≤ 0:             zoneTop    = 0    // cannot scroll further up
if scrollY ≥ maxScroll − 1: zoneBottom = H    // cannot scroll further down
```

A page that cannot scroll at all meets both conditions, so its zone is the whole window.

**Where the page has a frame,** the zone is then cut to the frame's box (ADR-0016), in window coordinates as of now: a fixed frame's box as cached, any other's moved up by `scrollY`.

```
zoneTop    = max(zoneTop, frameTop)
zoneBottom = max(zoneTop, min(zoneBottom, frameBottom))
```

The frame clips nothing, so the boxes of its text run on past it, under a header or a bottom bar inside the window, where the text cannot be seen. Cut to the frame, the zone holds none of that text, which is neither credited nor sampled by the covered-text check. In an app shell, where the window cannot scroll, the zone is thus the frame's box. A frame that fills the window, such as a smooth-scroll wrapper, leaves the zone as it is, and so does a page without a frame. A frame scrolled out of the window leaves the zone empty.

**The visible part of an element** is its span `[top − scrollY, top − scrollY + height]`, in window coordinates, cut to the zone and minus the covered strips. Converted to shares of the element's height, it is the element's *zone interval set*. Its *available* part is that set minus the element's *credited interval set*. Both sets are lists of disjoint `[start, end]` shares from 0 to 1. `IntervalSet` from 1.x can be reused.

## Covered text

ADR-0003. A check:

1. For each text element that overlaps the zone, find the part of its box that shows sideways: its box, read now, cut to the window and to the padding box, read now, of each element in its `clips`. Text may have moved sideways since the latest measurement, as a panel that slides in does, and the check samples it where it is (ADR-0016). A box that no longer shows, or shows over at most 1 px, is out of date, not covered, and gives no strip. Otherwise sample points at `x` in the middle of that part, clamped to the window's last column of pixels, `innerWidth − 1`, and at `y` every 20 px of the element's span inside the zone, starting 10 px from the span's top. The last, shorter strip is sampled in its middle, and `y` is clamped to the window's last row of pixels, `innerHeight − 1`, or to the frame's, its bottom − 1, where the frame ends higher: Chromium takes a point to the next whole pixel, so the middle of a strip thinner than a pixel at the window's bottom edge would fall below the window and hit nothing, and at the frame's bottom edge it would hit a bottom bar.
2. Ask `document.elementFromPoint(x, y)`. If the result is the element itself, something inside it or an element around it, the point is visible. Otherwise, as when it is another element or none at all, the 20 px strip around `y` is covered. The hit test skips an element with `pointer-events: none` or under `visibility: hidden` and gives what lies under it, which for such text is an element around it. Then nothing that can be hit lies over the text at that point, so the text counts as visible (ADR-0003). A fixed header, a banner or a pop-up is not around the text, so it still covers it.
3. Merge adjacent covered strips and store them in window coordinates. They stay valid while the page scrolls, because whatever covers text is almost always fixed to the window.

The check runs:

- at start;
- when a scroll ends, unless a fast scroll stops the clock: then once, when the fast scroll is released (see *Fast scrolling*);
- after the window changes size;
- every `config.coverageInterval` ms while the clock runs;
- every `config.coverageInterval` ms while covered text is the only thing that stops the clock: the page is visible, the visitor is present, no fast scroll is under way, and the zone holds uncredited text, all of it covered. Otherwise nothing would notice a pop-up or a consent dialog closing over the first screen until the visitor scrolled.

It never runs while the page is hidden. A measurement that waits for a change in size runs first (see *Geometry*), so that the check samples the text where it is. Any change in coverage settles the clock first, at the moment of the check.

## Presence

The visitor is **present** while the page is visible and either the window has focus or the visitor has used the page since the window lost focus (ADR-0002). The second case exists because many people keep an article in a window beside their work, and on a Mac a window can be scrolled without getting focus.

- **`visibilitychange`:** hidden settles the clock, stops it and emits a summary if one is due. Visible restarts the clock's accounting at the current time, so the hidden time is never credited.
- **`blur`:** the visitor is not present until they use the page or the window regains focus. **`focus`:** the visitor is present again.
- **Activity:** `scroll`, `wheel`, `pointermove`, `pointerdown`, `keydown`, `touchstart` and `selectionchange`. While the visitor is present and the window has focus, activity changes nothing, so the activity listeners other than `scroll` are added only after a `blur` and removed again on the first activity or on `focus`.
- **No idle timeout:** a visitor who sits still is not absent. The zone's cap is what stops the clock (ADR-0002).

## Fast scrolling

This follows the 2018 algorithm (`legacy/2018/src/js/modules/measuer.js`, `handleScroll`).

On each `scroll` event:

1. If no sample exists, store `(t, scrollY)` and stop.
2. If less than `config.scrollAverage` ms has passed since the sample, stop. This averages the speed and keeps the handler cheap.
3. Compute `speed = |scrollY − sampleY| / (now − sampleT) × 1000`, in px/s, then store the new sample.
4. If `speed ≥ config.scrollSpeed`, settle the clock (it ran until now) and set `fastScrollUntil = now + config.scrollRelease`. The clock stays stopped until then, and every later fast sample extends it.

Slow scrolling does not stop the clock, because many people read while they scroll slowly. The reading zone moves with it (see *The clock*).

**The end of a scroll** is the `scrollend` event or, where it is not supported (Safari before 26.2), 150 ms without a `scroll` event. It triggers a settle and a covered-text check.

**While a fast scroll stops the clock** (`now < fastScrollUntil`), the end of a scroll only settles, and marks a check as due. The timer, set for `fastScrollUntil` also when something else stops the clock by then (see *Scheduling*), runs that check when the fast scroll is released, and the periodic checks count from it. No text is credited until the release, and the clock starts again with strips checked then, so the metrics do not change. A script that scrolls step by step, as the CPU budget's fast scrolling does, ends a scroll at every step, and each would be a check of its own. Until the release, the covered strips are those of the latest check before it, as `inspect()` shows them.

## The clock

The clock is **running** when all of these hold:

- the page is visible;
- the visitor is present;
- `now ≥ fastScrollUntil`;
- some element has available text in the zone.

### Settling

`settle(now)` brings the state up to `now`. Every event handler calls it first, so the state between events is exact without any loop.

```
function settle(now):
    if clockWasRunning:
        budget = (now − lastSettle) / 60000 × readingSpeed     // letters
        credited = 0
        for each element in document order:                     // top down
            for each available interval of the element, top first:
                take = min(budget − credited, letters in the interval)
                credit the top `take` letters of the interval
                credited += take
                if credited == budget: break out of both loops
        readingTime += credited / readingSpeed × 60             // seconds
    lastSettle = now
    update scrollDepth if scrollY or geometry changed
    recompute zone intervals and the clock's running state
    add up the rendered letters and their credited letters  // the reading ratio
    emit milestones that are now reached (see Reporting)
    schedule()
```

- **Real time:** `now − lastSettle` is the real time that has passed (ADR-0006). If the budget is larger than the available letters, because the timer fired late, only the available letters are credited, so the clock "ran" only as long as it had text.
- **Credit within an element** goes from the top of each available interval downwards, so the uncredited remainder stays at the bottom. After a short scroll it is still in the zone.
- **During a slow scroll** the zone moves on every frame. Settling uses the zone from the previous settle for the time that has passed, and the scroll handler settles at most once every `config.scrollAverage` ms, at the speed sample. The error is a fraction of a second of credit placed a few pixels off, which is accepted.

### Scheduling

At most one timer exists (ADR-0006). While the clock runs, `schedule()` sets it to the earliest of:

| Event | Time from now |
|---|---|
| The zone's available text runs out | available letters ÷ reading speed |
| The next reading time milestone | milestone − reading time |
| The next reading ratio milestone | letters still needed ÷ reading speed |
| The next covered-text check | `coverageInterval` since the last check |

While the clock is stopped by a fast scroll, the timer is set to `fastScrollUntil`. If a scroll ended during it, the timer is set to `fastScrollUntil` also when something else stops the clock by then, such as the window losing focus, so that the check due at the release runs, but not while the page is hidden. Where `scrollend` is not supported, it is also set to the 150 ms end-of-scroll fallback. While covered text is the only thing that stops the clock, the timer is set to the next covered-text check. While a measurement waits for a change in size, the timer is also set to 200 ms after the latest measurement, whether the clock runs or not, but not while the page is hidden: showing the page measures at once. Otherwise no timer exists. When the timer fires, the handler settles, which reschedules.

Text that opens or closes changes the reading ratio's denominator (see *Metrics*). It is measured in the geometry batch, and the settle after it reschedules with the letters still needed for the next reading ratio milestone of the new denominator. Only milestones not yet emitted in the page view count: when the ratio falls below milestones already emitted, the timer is not set for them, because reaching them again reports nothing.

`getMetrics()` and `inspect()` settle to `performance.now()` before answering, and do not reschedule unless the state changed.

## Metrics

```
readingTime  = seconds the clock has run (accumulated in settle)
readingRatio = credited letters of rendered text ÷ all rendered letters  (0 when there are none)
scrollDepth  = rendered letters above the lowest point seen ÷ all rendered letters
```

**The reading ratio** counts the same text on both sides: the text rendered now (ADR-0016). Text that is not rendered, whether a whole text element or a part of one, is out of both sides while it is not rendered. Credit waiting for its part to be shown again is not counted until the part is shown, and then it returns to the numerator. Since an element's credited letters are at most its rendered letters, the ratio never exceeds 1.

The ratio can therefore fall when text opens, as scroll depth can, and by as much as the opened text's share of the rendered text: when "Read more" shows the last four fifths of a story, a ratio of 1 falls to 0.2. Milestones already emitted stay emitted and are not emitted again, and a summary may carry a lower reading ratio than the one before it. Conversely, a visitor who reads only the text above "Read more" has a high reading ratio until the rest is shown.

**The lowest point seen** is the highest value of `scrollY + innerHeight` so far, in document coordinates. The letters above it are all rendered letters of elements that lie entirely above it, plus the share of rendered letters of an element it cuts through. On a page that cannot be scrolled, scroll depth is 1 from the start. Scroll depth is measured from the text, so a long header or footer does not affect it, and covered strips are ignored. Text that is not rendered is left out of both sides until it is rendered: an element counts only its rendered letters, and one without any is cached with height 0 (see *Geometry*), with no position to be above or below. Scroll depth may therefore fall a little when an accordion below the lowest point opens; milestones already emitted stay emitted.

## Reporting

Reports are emitted to `subscribe()` receivers, each in its own `try`/`catch` that logs one `console.warn` per receiver, and then as DOM events (`docs/api-contracts.md`). `subscribe()` ignores a receiver that is not a function, with one warning, as when a site's script passes an option it left out. Such a receiver could never take a report, and its failure could not be recorded, which would cost the receivers after it and the DOM event every report, and `stop()` its clean-up. Each report goes once to each receiver registered when it is emitted. A receiver that subscribes during a report, or unsubscribes and subscribes again, gets the next one, so that a receiver that renews itself on every report cannot get the same report without end and hold the page. One unsubscribed during a report is skipped.

### The reporting threshold

Nothing is reported while `readingTime < config.reportingThreshold` (ADR-0008). When the threshold is reached, every milestone already reached is emitted at once: reading time first, then reading ratio, then scroll depth, each in ascending order.

### Milestones

- **Once:** each configured milestone is emitted once per page view, at the first settle where its metric is at or above it, also if the metric later falls below it and rises again, as the reading ratio and scroll depth can when text opens. Ratio and depth milestones compare `metric × 100` with the percentage.
- **Timing:** reading time and reading ratio milestones are reached while the clock runs, so they are scheduled. Scroll depth milestones are reached on scroll and on changes in size.
- **Order:** milestones reached at the same settle are emitted in the order above. A receiver or a listener of one that calls `stop()` or `reset()` ends the page view, and the milestones after it are not emitted (see *The end of a page view*).

### Summaries

A summary is due when the threshold has been reached and `floor(readingTime) − reportedSeconds ≥ 1`. Then `addedReadingTime = floor(readingTime) − reportedSeconds`, and `reportedSeconds` grows by the same amount. Whole seconds keep the add-ons' totals exact without fractions.

A due summary is emitted:

- on `visibilitychange` to hidden;
- on `pagehide`, which covers a page closed without being hidden first;
- on `stop()` and `reset()`.

Because only unreported seconds are sent, several summaries in one page view never count the same time twice. After a `pageshow` from the back/forward cache the page view continues, and milestones already emitted are not emitted again.

### The end of a page view

When `stop()` or `reset()` ends a page view, the core dispatches `kntnt-engagement-metrics:end` on `document`, with no detail, as the last step of `stop()`: after the summary, once the page view's state is complete, and before `stop()` returns, also when it is called while a report is delivered (below). A `stop()` without a page view running dispatches nothing.

- **Why:** an add-on that holds reports until its tool is ready sends or drops them when the page view ends, as when the page is left. In a single-page app, `reset()` ends each view without leaving the page, and without this event the reports of an earlier view could reach a tool that became ready on a later one, with the earlier view's title.
- **Not a report:** it goes to no `subscribe()` receiver. An add-on built for the two kinds of report would send a third kind as one of them.
- **Before the call returns, and after every report of the page view:** a receiver or a listener that calls `stop()` or `reset()` while a report is delivered ends the page view during it. The end event comes before the call returns, since a single-page app may go on to show its next view and make an add-on's tool ready, which would then get what the add-on holds of the ended view. No report of the page view comes after the end event either, since an add-on would hold it into the next page view. So the summary that the call emits reaches every receiver and listener, then the report being delivered reaches the receivers that it has yet to reach, and `document`, and then the end event follows. A listener on `document` is called while the report's DOM event is dispatched, and the listeners after it could hear the report only once it returns, after the end. When a listener ends the page view, the core therefore stops the event, and the listeners after it never hear that report: an add-on among them sends less, never more. It loses a milestone or, when the report is a summary, that summary's seconds. The milestones that the same settle reached after the report are not emitted.
- **One per page view:** a receiver of the summary that calls `stop()` ends the page view itself, and the outer `stop()` dispatches nothing more. One that calls `reset()` starts a new page view, which the outer `stop()` ends with an event of its own.
- **Hiding the page and `pagehide`** do not end the page view in the core, so they dispatch no end event. An add-on listens for `pagehide` itself.

## Text added later

- **`rescan()`:** runs steps 1–3 and 5 of *Start* again, so `config.exclude` is applied to the parts again. Elements that are still on the page keep their credit, including credit waiting for a part to be shown again, and new elements start uncredited. Credit is copied only from an element found again, from the fields the core set on it itself, so that names that a script or a prototype pollution bug put on `Object.prototype` give new text no credit. An element that has lost text keeps at most as many credited letters as it has left. Removed elements leave both sides of the reading ratio, with their credit. Reading time keeps the seconds already accumulated.
- **`config.observe`:** a `MutationObserver` on the text root (`childList`, `subtree`) triggers `rescan()`, debounced by 500 ms. A change while the page is hidden does no work: the rescan waits until the page is shown. So does a rescan that falls due while the page is hidden, after a change made while it was shown, also when the timer fires then to end a scroll where the browser lacks `scrollend`. It is off by default, because ads and other scripts change some pages constantly.
- **`reset()`:** ends the page view with its summary and the end event, and starts a new one. It re-arms the threshold and every milestone, so a single-page app reports each view on its own.

## Edge cases

| Case | Behaviour |
|---|---|
| No text | Nothing is reported, with one warning. `getMetrics()` returns zeros. |
| Page hidden at load | The clock starts when the page becomes visible. |
| Page that cannot scroll | The zone is the whole window, and scroll depth is 1 at once. An app shell, whose window cannot scroll either, is in the rows below. |
| Element taller than the window | Its credited interval set grows line by line, because geometry is cached and the zone is computed from `scrollY`, not from observer thresholds. |
| Closed accordion opened | Its height changes, the size observer re-measures, and its text becomes available. Its letters enter both sides of the reading ratio, which falls until they are credited. |
| An element whose size animates, such as a fold opened with a `max-height` transition, or a widget that grows and shrinks for ever | Measured at most once every 200 ms, so its last change is measured within 200 ms of it. Until then, an opening fold counts too few of its letters, and the text below it is credited at the positions of the latest measurement. Accepted. |
| Part of a text element not rendered, such as the answer in an FAQ item | Its letters are left out of the element until it is shown, and earn nothing. When it opens, the element's credit stays at its top and the part starts uncredited (ADR-0016). |
| Part credited, hidden and shown again | Its credit waits while it is hidden and returns when it is shown, so the clock does not run for it again. |
| Part shown or hidden without its element changing size, such as two tab panels of the same height | Noticed only at the next measurement. Accepted (ADR-0016). |
| `<noscript>`, `<style>` or `<script>` inside a text element | Not rendered, so it adds no letters. |
| Text folded by an element's `overflow`, as an accordion animated with `max-height`, `height` or `grid-template-rows` | Clipped away, so not rendered: it earns nothing, is out of both the reading ratio and scroll depth, and covers none of the text after it. When the fold opens, the size observer re-measures, and its text starts uncredited. Folded again, its credit waits (ADR-0016). |
| "Read more" preview that shows the first lines of a paragraph, or a teaser cut with `-webkit-line-clamp` | Counts its letters times the share of its height that is shown, about the letters of the lines shown. When it opens, its credit stays at its top and the rest starts uncredited (ADR-0016). |
| Slides of a carousel that are not shown, beside the visible one and clipped away sideways by the carousel, whether its track is moved by a transform or it scrolls sideways with scroll snapping | Out of sight, so not rendered: only the shown slide counts, and the covered-text check samples none of the others (ADR-0016). Moved to the next slide, which changes no size, the new slide counts from the next measurement, such as when the window is resized, if more than half of it is in then, and starts uncredited, and the old one stops counting then, its credit waiting. Until then the old slide keeps its letters and its place, and can earn credit if it is in the zone and not yet credited. Moved back and measured again, the old slide's credit returns, and the clock does not run for it. |
| A carousel that shows less than half of the next slide beside the shown one | The next slide does not count. A slide that a visitor stops just past halfway counts in full. |
| Autoplaying carousel | Its slides change without any change in size, so a change brings no measurement: the slide that showed at the latest measurement counts until the next one (ADR-0016). Accepted. |
| A panel fixed to the window that slides in from beside it by a transform | Out of sight until a measurement finds more than half of it in, then counted, credited and sampled by the covered-text check where it shows now (ADR-0016). |
| A line cut short with an ellipsis, as by `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` or Tailwind's `truncate`, whether the line cuts itself or lies in a box that cuts it, as a link does in a heading cut so | Counts all its letters, also those after the ellipsis, and they earn reading time though nobody sees them (ADR-0016). The same holds without the ellipsis, with `text-overflow: clip`, and in a box that scrolls on its own sideways. The error is one line per case. Accepted. |
| A paragraph that wraps, with `overflow: hidden`, holding a long word or address that runs past its edge | Counts all its letters, also those of the address that are clipped away: a clip sideways cuts no text. |
| A line that does not wrap and runs past the window's edge, with no element clipping it | All its letters count, as for a line cut short. |
| Paragraph wider than the window | In sight while it fills more than half of the window, so all its letters count. |
| Text above the top of the page, as at `position: absolute; top: -9999px` | Not rendered: it can never be scrolled to. Text moved from there into the page without a change in size is noticed at the next measurement. Where the page has a frame, the same holds for text above the top of the frame's content, such as a heading at `top: -9999px` in an app shell, while text scrolled up in the frame, above the top of the document, counts. |
| `overflow` on `<body>` or `<html>`, as when a page locks scrolling under a dialog | Ignored. |
| `overflow-x: hidden` on `<html>` or `<body>`, which makes `overflow-y` compute to `auto`, or `overflow-y: scroll` on `<html>` | Ignored: neither is ever the page's frame, so the zone follows the window as the page scrolls. |
| Text in a box that scrolls on its own, which holds only some of the text | Cut to the box as it is scrolled at the latest measurement. Scrolling inside the box is not followed. Accepted. |
| A box that scrolls on its own and holds most of an article, with the heading outside it | Not the page's frame, so its text is cut to the box's view at the latest measurement, and can reach a reading ratio of 1 early. Accepted. |
| A box around all the text that scrolls on its own or is fixed but is less than half the window high, such as a fold with `max-height: 0; overflow: auto` or a small box around a page's only paragraph | Not the page's frame, so its text is cut to the box as it is scrolled at the latest measurement: folded, it counts no letters, and partly shown, it counts the share shown. No covered strip lies over the visible text. |
| App shell: all the text in a box that scrolls on its own, as with `#app { height: 100vh; overflow-y: auto }`, while the window does not scroll | The box is the page's frame and clips nothing, so all the text counts. Scrolling inside it is not followed, also where text passes under a header inside the window: only the text in the window at the latest measurement can be credited, so the reading ratio and scroll depth stay low. Accepted. |
| A page that scrolls its text in `<body>`, with the window locked, as with `html { height: 100%; overflow: hidden } body { height: 100%; overflow-y: auto }` | `<body>` is never the page's frame, so the page has none, and its `overflow` clips nothing: all the text counts, and the zone is the whole window. As in an app shell, scrolling inside `<body>` is not followed, so only the text in the window at the latest measurement can be credited. Such a page is rare. Accepted. |
| App shell whose frame is shorter than the window, with a header or a bottom bar inside the window | The frame clips nothing, so the boxes of its text run on past it, under the bars. The zone ends at the frame's edges, so the text under the bars is neither credited nor checked for covering, and once the text in the frame is credited, an idle page makes no hit tests (ADR-0016). A bar that collapses or appears resizes the frame, which the size observer sees, and the zone follows the frame's new edges. |
| Frame that is not fixed, in a window that scrolls, such as a box that scrolls on its own below a header and above a footer | The frame's box moves with the page, like its text, so the zone is cut to where the frame is as the window scrolls. |
| A wrapper around all the text whose `overflow-y` computes to `auto` but which never scrolls, as under `overflow-x: hidden` alone or a clearfix's `overflow: auto`, inside a "Read more" preview | Not the page's frame, so the preview clips: only the letters it shows count, and the text it hides covers nothing (ADR-0016). |
| Smooth-scroll wrapper, as GSAP's ScrollSmoother lays out a page: the content in a fixed element with `overflow: hidden`, moved up by a transform as far as the window has scrolled | The wrapper is the page's frame and clips nothing, so all the text counts, and it is read as the window scrolls. The positions are measured with the transform applied, so they hold in document coordinates while the transform keeps up with the window's scroll. |
| Text element with no height, such as one folded with `height: 0; overflow: hidden` | No rendered letters until it gets a height, so it is out of both the reading ratio and scroll depth. Its credit waits while it is folded (ADR-0016). |
| Text for screen readers only, hidden with the usual class in a box of 1 px, such as Tailwind's `sr-only` | Clipped away, so not rendered: a part of a paragraph adds no letters, and a heading or paragraph of its own has none, earns nothing, is out of both the reading ratio and scroll depth, and is not marked covered (ADR-0016). |
| Text for screen readers only that is moved off the window instead, as with `position: absolute; left: -9999px` or `right: -9999px` | Out of sight, so not rendered: a heading of its own has no letters and covers nothing, and a span inside a paragraph adds none (ADR-0016). |
| Text moved aside by `text-indent: -9999px`, as for screen readers only | Counts and is credited, though nobody sees it, and covers nothing: its box stays in sight, and only its text moves. Finding the text's own position would cost more than it saves. A known limit (ADR-0016). |
| Text with `pointer-events: none`, on itself or on an element around it, such as the article | The hit test skips it and finds an element around it, so it counts as visible and is credited like other text, and once it is credited, an idle page makes no hit tests (ADR-0003). A fixed header, a banner or a pop-up over it still covers it, because none of them is around it. A cover with `pointer-events: none`, such as a fade over the end of a text, is still not found. |
| Text under `visibility: hidden` | Rendered (see *Geometry*), and skipped by the hit test as under `pointer-events: none`, so it is not marked covered and is credited, though nobody sees it, as text under `opacity: 0` is (ADR-0003). |
| Text with `pointer-events: none` over a layer that can be hit and is not around it, such as a background fixed behind the page, as with `main { position: relative; z-index: 1; pointer-events: none }` over a fixed element with `z-index: 0` | The hit test finds the layer, so the text is marked covered and earns nothing, and once the rest of the zone is credited, the check runs every `coverageInterval` while the visitor is present and the page idle. Accepted (ADR-0003). |
| A cover that is a pseudo-element of an element around the text, such as `article::after` or `body::before` | The hit test gives the element it belongs to, which is around the text, so the text under it counts as visible and is credited. A known limit. |
| Heading or card title that clips its own text with `overflow: hidden` and a tight line height, so that its glyphs run past its line box | Counts all its letters, also when its text is in a link: a clip that cuts away less than half a line cuts nothing. A font whose glyphs run more than half a font size past a tight line still loses letters, as some display fonts do at a line height of 0.9 or less. |
| `transform`, such as `scale()`, on an element around clipped text | Skews the shares, because `scrollHeight`, `clientHeight` and `clientTop` are measured before transforms and rects after them. A clip scaled together with its text is exact, and the error is about the clip's border times (1 − scale). Accepted. |
| `config.exclude` matches a part inside a text element | The part's letters are left out. An element whose letters all match is not text. |
| A page whose whole content lies inside a `<form>`, as ASP.NET Web Forms builds it, or inside a table used for layout | `exclude` is matched inside the text root, so a form or a table around the article or the `main` leaves nothing out, while a table, a `nav` or a form inside it is still left out (ADR-0016). A page with neither has the body as its text root, with the form or table inside it, so all its text is left out and nothing is reported, with one warning. Such a site sets `root`, as it should anyway: with the body as its root, the text of its header and footer counts too. A known limit. |
| Visitor reads below the reading speed | Their reading time is capped at the text available. This under-counting is accepted (ADR-0002). |
| Visitor reads above the reading speed | They scroll before the zone is credited. The rest stays available, so little is lost except at the very end. That is why the last reading ratio milestone is 90 % (ADR-0009). |
| `scrollY` jumps, e.g. via an anchor | The text in between was never in the zone, so it earns nothing. Scroll depth counts what lies above the lowest point seen. |
| Iframes | Only the document the core runs in is measured. |
| Browser without the required APIs | The core does nothing and raises nothing (ADR-0005). The IIFE checks for `Intl.Segmenter`, `ResizeObserver` and `Element.prototype.checkVisibility` before it starts. |

## Performance rules

These rules are budgeted in CI (ADR-0015):

- No loop, no `requestAnimationFrame`, and at most one timer.
- Every listener is `passive` where the option applies. The scroll handler does arithmetic only: it reads `scrollY` and `performance.now()`, and settles at most once per `scrollAverage`.
- Layout is read only in the geometry batch and in the covered-text check.
- A change in size measures the geometry at most once every 200 ms.
- While the page is hidden, the core makes no covered-text check, reads no layout on an event, an observer's callback or the timer, and sets no timer but one that ends a scroll where the browser lacks `scrollend`. What it is asked for then, it does: the settle and the summary of the hide itself, what a script asks for through the measurer's methods, such as `getMetrics()`, and the one measurement of a `start()`, a `reset()` or a `rescan()`, also one that `configure()` starts.
- `getMetrics()` does arithmetic on cached values only.
