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
   - drop elements that match `config.exclude` or lie inside an element that does (`el.closest(exclude)`);
   - **drop nested matches:** keep only the outermost of elements that contain one another, so that no letter counts twice. A `<p>` inside a matched `<li>` is dropped, and the `<li>` counts its letters.
   - **find each element's parts:** the elements inside it, itself included, that hold some of its text directly. Drop parts that match `config.exclude` or lie inside an element that does, as for whole elements, so that an advert inside a paragraph is not measured (ADR-0016).
   - keep elements whose height is 0, or whose letters are none of them rendered, such as closed accordions or slides out of sight (see *Geometry*). They simply never overlap the zone until they open or come into sight, and the observers (below) notice when they do.

   Every `querySelectorAll`, `closest` and `matches` call is wrapped in `try`/`catch`. An invalid selector logs one warning and leaves the list empty.
3. **Count the letters** of each part once (see *Counting letters*). Elements whose parts have 0 letters in all, rendered or not, are dropped. An element whose letters all match `config.exclude` is therefore not text.
4. **If no text is left,** log one warning, set `stoppedBy` to `no-text`, register nothing, and report nothing.
5. **Measure the geometry** (see *Geometry*).
6. **Register listeners,** all through one `AbortController`, all `passive` where the option applies:
   - on `window`: `scroll`, `scrollend` (where supported), `resize`, `focus`, `blur`, `pagehide`, `pageshow`, `load`;
   - on `document`: `visibilitychange`, plus the activity events under *Presence*.
7. **Observe sizes:** a `ResizeObserver` on `document.documentElement`, on the text root, on each text element and on the page's frame, if it has one (see *Geometry*). **Observe sight:** an `IntersectionObserver` on each text element and each of its parts (see *Geometry*, *Text that comes into sight*). If `config.observe` is set, also a `MutationObserver` on the text root (see *Text added later*).
8. **Set the state.** The page is visible if `document.visibilityState === 'visible'`. The window has focus if `document.hasFocus()`. A page opened in a background tab therefore starts hidden.
9. **Check for covered text** (see *Covered text*), then **settle and schedule** (see *The clock*).

`stop()` settles, emits a summary if one is due (see *Reporting*), aborts the controller, disconnects the observers and clears the timer. `reset()` is `stop()` followed by `start()` with all state cleared.

## Counting letters

- **Text:** the text that each part of an element holds directly, with each run of whitespace replaced by one space. An element's letters are the letters of its rendered parts that no clip cuts away (see *Geometry*). The parts are counted once, when the text is found, so that showing or hiding one never counts letters again.
- **Unit:** one letter per grapheme cluster that begins with a letter or a digit, from `Intl.Segmenter` with `granularity: 'grapheme'`, tested with `/^[\p{L}\p{N}]/u`. Spaces and punctuation are not counted (ADR-0004).
- **Shortcut:** a cheaper count is allowed when it gives the same result. An example is counting `[\p{L}\p{N}]` code points when the text contains no combining marks and no characters outside the Basic Multilingual Plane. It must be tested against the exact count.
- **Spread:** within an element, letters are assumed to be spread evenly over its height. A share *s* of the element's height therefore holds *s × letters* letters. Within a line that does not wrap, they are assumed to be spread evenly over its width (see *Geometry*).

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

**Text out of sight.** Text that is out of sight sideways, or above the top of the page, counts as not rendered (ADR-0016). A text element's box, and the box in which a part's text is rendered, are each looked at in the same batch:

- **Out of sight sideways** is a box of which no more than half of its width lies inside the window and inside every box around it that clips it sideways (see *Clipped text*), as do the slides of a carousel that are not shown, a panel that waits beside the window to slide in, and text for screen readers only moved off the window with `position: absolute; left: -9999px`. More than half counts a slide in full or not at all, because the letters of text that wraps, as a slide's do, are spread over its height only: the edge of the next slide that a carousel shows does not count, while a slide that a visitor stops halfway may be credited in full. A box wider than the space it is shown in, the window or a narrower box around it that clips it sideways, is in sight when it fills more than half of that space, so a paragraph wider than the window counts. A box with no width has nothing to cut, and counts.
- **Above the top of the page** is a box whose bottom is at or above the top of the document, `rect.bottom + scrollY ≤ 0`, as at `top: -9999px`. The window can never be scrolled to it. Where the page has a frame, text scrolled up in the frame lies above the top of the document, though the frame can scroll back to it, so the top of the frame's content takes the place of the document's: the top of the frame's box less its `scrollTop`, cached with the box (see below). Text above it, such as a heading at `top: -9999px` in an app shell, can never be scrolled into the frame, and is not rendered. A fixed frame's content is taken to move with the page, as a smooth-scroll wrapper moves it and as the text's positions are taken to, so the top of its content in the window, where it lies while the window is not scrolled, is also its top in the document.
- **A text element out of sight** has no rendered letters, and its parts are not looked at. **A part out of sight**, such as a span moved off the window inside a paragraph that is in sight, adds no letters, and the element keeps its other letters. An element left without letters is cached with height 0, as below.
- **Noted for the observer:** for each box it looks at, the batch notes whether it is in sight, the part of the window that the boxes around it that clip it sideways leave, and the width of the space it is shown in. The `IntersectionObserver` compares its reports with these notes (see *Text that comes into sight*, below).

**Clipped text.** Text that an element's `overflow` clips away cannot be seen, and counts as not rendered (ADR-0016). Accordions and "Read more" previews folded with `max-height`, `height` or `grid-template-rows` clip their text this way, and so do teasers cut with `-webkit-line-clamp` and lines cut short with `text-overflow: ellipsis`. Rendered letters, wherever this document speaks of them, are thus those that the clips leave.

- **An element clips** its content to its padding box: from top to bottom when its computed `overflow-y` is not `visible`, and sideways when its `overflow-x` is not. `overflow-x: hidden` alone makes `overflow-y` compute to `auto`, so such an element clips from top to bottom too, usually without cutting anything. A clip from top to bottom cuts the text, as below. A clip sideways cuts only a line that does not wrap (see *A line that does not wrap*), and text of which it leaves no more than half is out of sight (see *Text out of sight*). An element with `display: inline` or `display: contents` clips nothing, because `overflow` does not apply to it.
- **`<body>` and `<html>`:** their `overflow` is ignored. It usually applies to the window, as when a page locks scrolling under a dialog. The window itself clips sideways.
- **The page's frame:** the innermost element around all the text that scrolls on its own, with `overflow-y: auto` or `scroll` and content higher than its box (`scrollHeight > clientHeight`), or is fixed (`position: fixed`), and whose `clientHeight` is at least half the window's height, as the box an app shell scrolls its text in, or the wrapper of a smooth-scroll library. Like `<body>` and `<html>`, it and every element around it clip nothing, neither from top to bottom nor sideways, while folds inside it still clip. A frame stands in for the window, so it is about as high as the window, less a header or a footer outside it. A smaller box around all the text, such as a fold with `max-height: 0; overflow: auto` or a small box that scrolls on its own around a page's only paragraph, is not the frame, and clips like any other: left out, its text would count unseen and its box lie over the page, where the covered-text check would mark it covered. Nor is a wrapper whose `overflow-y` computes to `auto` but which never scrolls, because nothing limits its height, as under `overflow-x: hidden` alone or a clearfix's `overflow: auto`. Taken for the frame, it would turn off a fold around it, such as a "Read more" preview around the whole article. Cut to its view, only the text in view at the latest measurement would count, because the core follows only the window's scroll. No text follows the frame, so its clip cannot leave a box over the text after it. But the frame clips nothing, so its text's boxes run on past it, and where it is shorter than the window, under a header or a bar inside the window. The reading zone therefore ends at the frame's edges (see *The reading zone*). Only the elements from the one around both the first and the last text upwards hold all the text, so only their styles are read.
- **The cut box.** A text element's box is cut to the clips of the elements around it, and its cached `top` and `height` are those of the part that is left. The zone, the covered-text check and scroll depth thus see only what can be seen. A box clipped away entirely has no height, and with it no rendered letters.
- **A part's rendered share.** A part's letters count times the share of its text's height that no clip cuts away: neither its own clip, its text element's nor those of the elements around them. A line that does not wrap also counts only the share of its width that the clips show sideways, which multiplies this share (see *A line that does not wrap*). Its text's height is that of its box. When the part clips its own content and the content runs past the box, as under the part's own `-webkit-line-clamp` or `max-height`, its text's height is that of its content, its scroll height, from the top of its padding box as it is scrolled. Its own clip cuts it only then, so that the borders of a part whose text fits cut nothing. A clip that cuts away less than half a line, less than half the font size of the part's text, cuts nothing, unless it cuts away all of it. With a tight line height the glyphs run past the line box, and Chromium counts them in the scroll height and makes an inline box taller than its line, so a heading or a card title that clips its own text with `overflow: hidden` would otherwise lose letters to its own glyphs. A hidden line is about a font size high, and that overhang is less than half of it. A part that does not clip is measured by its box, also when something in it, such as a float, runs on below it. Letters are spread evenly over the text's height, as everywhere in the model, and over the width of a line that does not wrap. An element's rendered letters are the sum over its parts, rounded to whole letters. A share that moves by a fraction of a pixel between measurements then seldom changes them, and with them where the element's credit is placed (see *Credit when letters change*).
- **A line that does not wrap.** A part whose text does not wrap, with a computed `text-wrap-mode` of `nowrap`, as under `white-space: nowrap` or `pre`, also counts only the share of its line's width that the clips sideways show: its own, if it clips its content sideways, and those of the elements around it (ADR-0016). Lines cut short with `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`, as by Tailwind's `truncate`, are such lines, with or without the ellipsis, and so is a link in a heading cut so. Letters are spread evenly over the line's width, and this share multiplies the share from top to bottom before the element's letters are rounded. The line's width is that of the part's content, its scroll width, which runs past its box when the line does not fit. An inline part, such as a link, has no scroll width, and its box is as wide as its line. The line is taken to start at the left of the part's padding box, which it cuts to its padding box if it clips its content sideways. A line that runs past the left edge, as right-to-left text does, or that is scrolled, still covers the padding box, so the share shown is the same. A box that scrolls on its own sideways thus cuts its line as it is scrolled when the geometry is measured, and scrolling inside it is not followed. A cut sideways of less than half the font size cuts nothing, unless it cuts away all of it, as from top to bottom: a box's width in whole pixels, or the glyphs of italics leaning out of it, then cuts no letters. Text that wraps is not cut sideways, also when a long word or address runs past the edge: its content is then wider than its box, though only that word runs past, and the share of its width would leave out letters of every line. Only the part's style is read to tell, and its layout only for a line that does not wrap where something clips it sideways, so text that wraps reads no more layout. Only the clips of elements cut a line: one that runs past the window's edge with nothing clipping it counts all its letters.
- **A box that scrolls on its own** (`overflow-y: auto` or `scroll`) and holds only some of the text cuts its text to the box as it is scrolled when the geometry is measured. Scrolling inside the box is not followed. This is accepted. A box that scrolls on its own sideways cuts a line that does not wrap in the same way (see *A line that does not wrap*).
- **Text for screen readers only.** The usual class that hides text from the eye but not from screen readers, such as Tailwind's `sr-only`, clips it with `overflow: hidden` to a box of 1 px, and so clips its text away. A cut box at most 1 px high has no rendered letters, and neither has a part whose text is shown over at most 1 px where an element clips it: one around it, or the part itself when its text does not fit. A part that small that nothing clips counts in full. The metrics model a sighted reader (ADR-0002, ADR-0003), and text shown over a single pixel cannot be read. Text for screen readers only that is moved off the window instead is out of sight (see *Text out of sight*), unless only its text is moved, as with `text-indent: -9999px` (see *Edge cases*).

An element whose cut box is at most 1 px high has no rendered letters either (ADR-0016). Text folded to nothing, as under `height: 0; overflow: hidden`, or clipped to the box of 1 px of text for screen readers only, cannot be seen. With no height it is never in the zone, and the covered-text check cannot hit a box of 1 px, so it marks the box covered. Either way it could never be credited and would hold the reading ratio below 1.

An element without rendered letters is cached with height 0, whether the element itself is not rendered or only its parts are not. In Chromium text that is not rendered may still have a box, which overlaps the text after it. Without this rule it could earn credit while unseen, and the covered-text check would find the visible text on top of it and mark that strip covered for all text.

**Credit when letters change.** When an element's rendered letters change, the letters it has credited stay credited and are placed at the top of the element, and the part that opened starts uncredited. If the element now has fewer rendered letters than it has credited, it is credited in full, and the rest of its credit waits until its part is shown again. So a part that is hidden and shown again keeps its credit, and no letter is credited twice. A part that opens above text already credited gets the credit on the wrong lines, though in the right amount. No element is credited with more letters than it has, rendered or not.

> Example: an `<li>` holds a question of 21 letters, credited `[[0, 1]]`, and an answer of 516 letters under `display: none`. When the answer opens, the element has 537 letters and its credit is `[[0, 21/537]]`. If all 537 are credited and the answer is closed, the element has 21 letters, credited `[[0, 1]]`, and 516 credited letters wait. When it opens again, all 537 are credited, and the clock does not run for it.

It also caches `maxScroll = document.documentElement.scrollHeight − innerHeight`, floored at 0, and, where the page has a frame, the frame's box: the part of the window in which the frame shows its content, its padding box less a scrollbar along its bottom, from `rect.top + clientTop` to that plus `clientHeight`, and the top of its content, that top less `scrollTop` (see *Text out of sight*). A fixed frame (`position: fixed`) keeps its place in the window as the page scrolls, so its box is cached in window coordinates. Any other frame moves with the page, like its text, so its box is cached in document coordinates, and follows `scrollY` between measurements.

The batch runs:

- at start;
- when the `ResizeObserver` reports a change on the document, the root, any text element or the page's frame. A bar that appears or collapses resizes the frame but not the text;
- when the `IntersectionObserver` reports a text element or a part that has come into sight or left it since the latest measurement, also in its first reports after a pause for a transition (see *Text that comes into sight*, below);
- on the window's `resize`;
- on `load`;
- when `document.fonts.ready` resolves;
- when the page is shown again after it was hidden;
- on `pageshow`: when the page is restored from the back/forward cache, and on a first load, where it comes after every `load` listener, the page's own included, which may clip or move text without changing any size.

The batch comes after a settle, so that the time until then is credited to the text as it was laid out, and the settle after it credits nothing more. A part is thus found to open or close when its text element, the root or the document changes size, as they do when a fold opens or closes. A part shown or hidden without such a change, as when two tab panels of the same height swap, is noticed only at the next measurement, such as when the window changes size. This is an accepted limit (ADR-0016).

**Text that comes into sight** or leaves it changes no size, as when a fixed panel or a carousel's track is moved by a transform, a scroll-snap carousel is scrolled sideways, or an element is moved from `left: -9999px` into the window. An `IntersectionObserver` notices it, without polling (ADR-0016):

- **What it observes:** each text element and each of its parts. It is set up and disconnected with the other observers, and does nothing while nothing moves. It observes nothing while a transition moves a box by a transform (below).
- **Its root** is the window stretched far above and below it, with the root margin `100000px 0px`. Text that keeps its place sideways then keeps its intersection ratio as the window scrolls, so scrolling the window reports nothing, while the window's sides still cut the text. The margin does not quiet a box that scrolls on its own, such as the page's frame: the box clips what the observer sees, so text that scrolls across its edges is reported (see *Most reports agree*, below).
- **Its thresholds** are `[0.001, 0.5, 0.501]`, shares of a box's area. A box is in sight when more than half of its width is, so the observer reports a box that crosses half, and one that moves on from exactly half. A box wider than its space, or partly clipped from top to bottom, can cross the rule's boundary at another share of its area. It is then noticed at the next measurement, or at the observer's first reports after a pause for a transform transition anywhere on the page, which compare every box with the latest measurement (see *Edge cases*). In Chromium a box that only touches the edge of a clip intersects at a ratio of 0, so a slide moved from in sight to beside it crossed no threshold of 0. A threshold just above 0 is crossed.
- **Measured again only where a report disagrees** with the latest measurement. The callback reads no layout, only each entry's own rects. Where the entry's intersection has height, its width is what shows sideways, through the clips as they are now. Where it has none, because a box around the text clips it away from top to bottom, or because the text lies beside the window or its clip, the entry's box is compared with the space noted for it in the latest measurement. A box with no size, or one the latest measurement did not look at, such as text not rendered, tells nothing. `isIntersecting` is not used, because it is true for a box that only touches an edge, as the specification allows.
- **Most reports agree.** The observer reports every threshold a box crosses, and every box once when it is observed. Text that scrolls across the edges of the page's frame, or of a box that scrolls on its own, crosses thresholds and is reported, because the box clips what the observer sees. But it keeps its place sideways, so its reports agree with the latest measurement and bring none: scrolling inside such a box is still not followed. A slide moved by a transform transition brings at most one measurement, when the transition ends. A slide moved otherwise, as by a scroll-snap carousel, brings one, or two when the slide that leaves and the slide that comes in cross half in different frames, wherever the carousel is on the page.
- **Paused while a transition moves a box by a transform.** While anything is observed for sight, Chromium runs the main thread on every frame of a `transform` transition, which it otherwise runs on the compositor alone, whatever is observed. So the core listens on `document`, in the capture phase so that a page that stops the events at their element does not hide them, for `transitionrun`, `transitionend` and `transitioncancel` whose property is `transform`, `translate`, `rotate` or `scale`, and counts the transitions that run by element. While any runs, the observer is disconnected. When the last one ends, the single timer observes the text and its parts again, at once but in a task of its own, and the observer's first reports, one for every box, are compared with the latest measurement as all its reports are. Text that such a transition moves into sight or out of it is thus noticed when the transition ends, not when it crosses half. Until then, a slide that leaves can earn credit while it slides out, if it is in the zone and not yet credited. Any such transition on the page pauses the observer, such as a button's hover effect. An end with no start, as of a transition that began before the core started, is ignored, and a transition reversed halfway, which the browser cancels and runs again, ends when the new one does. A transition restarted while it runs, as on an element that follows the pointer or in a parallax smoothed by a transition, is cancelled and runs again in the same frame, the cancel first in Chromium. It only moves the timer: a cancel that comes first sets it to observe at once, and the new run sets it back before it fires, so the restart neither observes nor disconnects, and settles nothing. A CSS animation (`@keyframes`) or one made with the Web Animations API is not a transition, and pauses nothing.
- **The guard.** A transition whose end never reaches the document, as when its element is removed while it runs, must not leave sight unobserved for the rest of the page view, nor transitions restarted again and again for as long as they go on. So nothing is unobserved for more than 2 s at a time: 2 s after the pause began, the single timer forgets every transition and observes again, as when the last one ends. A transition that still runs then is observed for its remaining frames, and its end, or its cancel when it is restarted, changes nothing. A forgotten transition whose end never comes, on an element still in the document, leaves the next end on that element to change nothing instead, so that the element's next transition holds the pause until the guard. The pause's start is kept until the observer has reported, so that it observes for real between two pauses: a transition that starts before then does not pause it, and the first report pauses it again, from then, if a transition runs. Transitions restarted on every frame thus leave sight unobserved for 2 s, then observed until the observer's first reports a frame later, which measure what came into sight or left it meanwhile, then unobserved for 2 s again. The timer is not set for the guard while the page is hidden, where the core does no work: showing the page sets it, and a guard overdue then observes at once. The transitions of carousels, panels and hover effects mostly last well under 1 s, so 2 s seldom cuts one short, and text moved into sight or out of it meanwhile is still noticed soon. The guard reads no layout and adds no timer (ADR-0006).

These are the only layout reads outside the covered-text check. The computed styles that tell rendered parts apart, and the clips, are read in the same batch. Nothing else reads layout: not the scroll handler, not the timer, not the observers' callbacks, and not `getMetrics()`.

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

It never runs while the page is hidden. Any change in coverage settles the clock first, at the moment of the check.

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

While the clock is stopped by a fast scroll, the timer is set to `fastScrollUntil`. If a scroll ended during it, the timer is set to `fastScrollUntil` also when something else stops the clock by then, such as the window losing focus, so that the check due at the release runs, but not while the page is hidden. While transitions keep sight unobserved, it is also set to when sight is observed again: at once when the last of them has ended, and at the guard's time, 2 s after the pause began, at the latest, but not while the page is hidden (see *Text that comes into sight*). A transition only moves the timer, without a settle. Where `scrollend` is not supported, it is also set to the 150 ms end-of-scroll fallback. While covered text is the only thing that stops the clock, the timer is set to the next covered-text check. Otherwise no timer exists. When the timer fires, the handler settles, which reschedules.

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

Reports are emitted to `subscribe()` receivers, each in its own `try`/`catch` that logs one `console.warn` per receiver, and then as DOM events (`docs/api-contracts.md`).

### The reporting threshold

Nothing is reported while `readingTime < config.reportingThreshold` (ADR-0008). When the threshold is reached, every milestone already reached is emitted at once: reading time first, then reading ratio, then scroll depth, each in ascending order.

### Milestones

- **Once:** each configured milestone is emitted once per page view, at the first settle where its metric is at or above it, also if the metric later falls below it and rises again, as the reading ratio and scroll depth can when text opens. Ratio and depth milestones compare `metric × 100` with the percentage.
- **Timing:** reading time and reading ratio milestones are reached while the clock runs, so they are scheduled. Scroll depth milestones are reached on scroll and on changes in size.
- **Order:** milestones reached at the same settle are emitted in the order above.

### Summaries

A summary is due when the threshold has been reached and `floor(readingTime) − reportedSeconds ≥ 1`. Then `addedReadingTime = floor(readingTime) − reportedSeconds`, and `reportedSeconds` grows by the same amount. Whole seconds keep the add-ons' totals exact without fractions.

A due summary is emitted:

- on `visibilitychange` to hidden;
- on `pagehide`, which covers a page closed without being hidden first;
- on `stop()` and `reset()`.

Because only unreported seconds are sent, several summaries in one page view never count the same time twice. After a `pageshow` from the back/forward cache the page view continues, and milestones already emitted are not emitted again.

## Text added later

- **`rescan()`:** runs steps 1–3 and 5 of *Start* again, so `config.exclude` is applied to the parts again. Elements that are still on the page keep their credit, including credit waiting for a part to be shown again, and new elements start uncredited. An element that has lost text keeps at most as many credited letters as it has left. Removed elements leave both sides of the reading ratio, with their credit. Reading time keeps the seconds already accumulated.
- **`config.observe`:** a `MutationObserver` on the text root (`childList`, `subtree`) triggers `rescan()`, debounced by 500 ms. It is off by default, because ads and other scripts change some pages constantly.
- **`reset()`:** ends the page view with its summary and starts a new one. It re-arms the threshold and every milestone, so a single-page app reports each view on its own.

## Edge cases

| Case | Behaviour |
|---|---|
| No text | Nothing is reported, with one warning. `getMetrics()` returns zeros. |
| Page hidden at load | The clock starts when the page becomes visible. |
| Page that cannot scroll | The zone is the whole window, and scroll depth is 1 at once. An app shell, whose window cannot scroll either, is in the rows below. |
| Element taller than the window | Its credited interval set grows line by line, because geometry is cached and the zone is computed from `scrollY`, not from observer thresholds. |
| Closed accordion opened | Its height changes, the size observer re-measures, and its text becomes available. Its letters enter both sides of the reading ratio, which falls until they are credited. |
| Part of a text element not rendered, such as the answer in an FAQ item | Its letters are left out of the element until it is shown, and earn nothing. When it opens, the element's credit stays at its top and the part starts uncredited (ADR-0016). |
| Part credited, hidden and shown again | Its credit waits while it is hidden and returns when it is shown, so the clock does not run for it again. |
| Part shown or hidden without its element changing size, such as two tab panels of the same height | Noticed only at the next measurement. Accepted (ADR-0016). |
| `<noscript>`, `<style>` or `<script>` inside a text element | Not rendered, so it adds no letters. |
| Text folded by an element's `overflow`, as an accordion animated with `max-height`, `height` or `grid-template-rows` | Clipped away, so not rendered: it earns nothing, is out of both the reading ratio and scroll depth, and covers none of the text after it. When the fold opens, the size observer re-measures, and its text starts uncredited. Folded again, its credit waits (ADR-0016). |
| "Read more" preview that shows the first lines of a paragraph, or a teaser cut with `-webkit-line-clamp` | Counts its letters times the share of its height that is shown, about the letters of the lines shown. When it opens, its credit stays at its top and the rest starts uncredited (ADR-0016). |
| Slides of a carousel that are not shown, beside the visible one and clipped away sideways by the carousel, whether its track is moved by a transform or it scrolls sideways with scroll snapping | Out of sight, so not rendered: only the shown slide counts, and the covered-text check samples none of the others (ADR-0016). Moved to the next slide, which changes no size, the new slide counts once more than half of it is in and starts uncredited, and the old one stops counting once more than half of it has gone, its credit waiting. Where a transform transition moves the track, both happen when the transition ends, and until then the old slide can earn credit while it slides out. Moved back, the old slide's credit returns, and the clock does not run for it. |
| A slide wider than its carousel, or a box partly clipped from top to bottom, as by a fold or a preview, that comes into sight or leaves it without any change in size | The observer's thresholds are shares of the box's area, while the rule is half of the box's width, or half of the space for a box wider than its space. Such a box can cross the rule's boundary without crossing a threshold: a slide one and a half times as wide as its carousel shows once a third of its area does, and a box of which a fold shows a quarter of its height crosses half of its width when an eighth of its area shows. It is then noticed at the next measurement, such as when something changes size or the window is resized, or at the observer's first reports after a pause for a transform transition anywhere on the page, which compare every box with the latest measurement: such a slide moved by a transform transition is noticed when the transition ends. A box moved otherwise, as in a carousel that scrolls sideways with scroll snapping, waits for either. A known limit. A threshold per box would take an observer per box, and more thresholds would bring more reports while the window scrolls a smooth-scroll wrapper, whose text crosses the wrapper's edges. |
| A carousel that shows less than half of the next slide beside the shown one | The next slide does not count. A slide that a visitor stops just past halfway counts in full. |
| Autoplaying carousel | Each change of slide brings a measurement, wherever the carousel is on the page (ADR-0016). Accepted. Moved by a transform transition, the change brings one when the transition ends, and nothing is observed for sight while it runs, so the main thread sleeps through it as without the library. Moved otherwise, as by scroll snapping, it brings one, or two when the slides cross half in different frames. |
| A panel fixed to the window that slides in from beside it by a transform | Out of sight until more than half of it is in, then counted, credited and sampled by the covered-text check where it shows now. Slid in by a transition, it counts when the transition ends. |
| Any transition of `transform`, `translate`, `rotate` or `scale` on the page, such as a button's hover effect | Nothing is observed for sight while it runs, and text moved into sight or out of it meanwhile is noticed when it ends (ADR-0016). Accepted. |
| A transition whose end never reaches the document, as one on an element removed while it runs | Sight is observed again 2 s after the pause began, and whatever came into sight or left it meanwhile is measured then (ADR-0016). |
| A transition restarted again and again, as on an element that follows the pointer, or a parallax smoothed by a transition | Sight is unobserved for 2 s at a time, then observed until the observer has reported, which measures whatever came into sight or left it meanwhile, and then paused again (ADR-0016). A restart only moves the timer. Accepted. |
| A CSS animation of a transform, such as a spinner, or one made with the Web Animations API | Not a transition, so sight stays observed, and Chromium runs the main thread on every frame of it while the library runs. A known limit. |
| A line cut short with an ellipsis, as by `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` or Tailwind's `truncate`, whether the line cuts itself or lies in a box that cuts it, as a link does in a heading cut so | Counts its letters times the share of its width that is shown, about the letters before the ellipsis, and only those earn reading time. The same holds without the ellipsis, with `text-overflow: clip`, and for a line that does not wrap where it runs past a box around it that clips it sideways, while the box is in sight. When the whole line comes to show, as when its box widens, the size observer re-measures, its credit stays at its start and the rest starts uncredited (ADR-0016). |
| A line that does not wrap in a box that scrolls on its own sideways | Cut to the box as it is scrolled at the latest measurement, which shows the same share of the line wherever it is scrolled. Scrolling inside the box is not followed. |
| A paragraph that wraps, with `overflow: hidden`, holding a long word or address that runs past its edge | Counts all its letters, also those of the address that are clipped away: only a line that does not wrap is cut sideways (ADR-0016). |
| A line that does not wrap and runs past the window's edge, with no element clipping it | All its letters count: only the clips of elements cut a line. |
| Paragraph wider than the window | In sight while it fills more than half of the window, so all its letters count. |
| Text above the top of the page, as at `position: absolute; top: -9999px` | Not rendered: it can never be scrolled to. Text moved from there into the page without a change in size is noticed at the next measurement, or at the observer's first reports after a pause for a transform transition, but not by the observer before, because its root reaches far above the window. Where the page has a frame, the same holds for text above the top of the frame's content, such as a heading at `top: -9999px` in an app shell, while text scrolled up in the frame, above the top of the document, counts. |
| `overflow` on `<body>` or `<html>`, as when a page locks scrolling under a dialog | Ignored. |
| Text in a box that scrolls on its own, which holds only some of the text | Cut to the box as it is scrolled at the latest measurement. Scrolling inside the box is not followed: the intersection observer reports text that scrolls out of the box's view or into it, for the box clips what the observer sees, but the text keeps its place sideways, so the reports agree with the latest measurement and bring none. Accepted. |
| A box that scrolls on its own and holds most of an article, with the heading outside it | Not the page's frame, so its text is cut to the box's view at the latest measurement, and can reach a reading ratio of 1 early. Accepted. |
| A box around all the text that scrolls on its own or is fixed but is less than half the window high, such as a fold with `max-height: 0; overflow: auto` or a small box around a page's only paragraph | Not the page's frame, so its text is cut to the box as it is scrolled at the latest measurement: folded, it counts no letters, and partly shown, it counts the share shown. No covered strip lies over the visible text. |
| App shell: all the text in a box that scrolls on its own, as with `#app { height: 100vh; overflow-y: auto }`, while the window does not scroll | The box is the page's frame and clips nothing, so all the text counts. Scrolling inside it is not followed, also where text passes under a header inside the window: only the text in the window at the latest measurement can be credited, so the reading ratio and scroll depth stay low. Accepted. |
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
| `transform`, such as `scale()`, on an element around clipped text | Skews the shares, because `scrollHeight`, `clientHeight` and `clientTop`, and sideways `scrollWidth`, `clientWidth` and `clientLeft`, are measured before transforms and rects after them. A clip scaled together with its text is exact, and the error is about the clip's border times (1 − scale). Accepted. |
| `config.exclude` matches a part inside a text element | The part's letters are left out. An element whose letters all match is not text. |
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
- The core reads no layout and does no work while the page is hidden.
- `getMetrics()` does arithmetic on cached values only.
