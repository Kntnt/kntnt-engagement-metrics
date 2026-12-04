# Text that is not rendered is left out until it is

A page often holds text the visitor cannot see until they ask for it: a closed accordion, the answers in an FAQ list, a tab panel that is not shown, the rest of a story behind "Read more". Such text can neither be read nor seen. It earns no reading time, and it is not part of the text that the reading ratio and scroll depth are measured against. It enters both when it is rendered, and leaves them again if it is hidden. This holds for a part of a text element as much as for a text element of its own: a list item counts only the letters of its rendered parts.

Text is not rendered when it has no box or its content is skipped: under `display: none` or `hidden`, in a closed `<details>`, under `content-visibility: hidden` or `hidden="until-found"`, and inside `<noscript>`, `<style>` and `<script>`. Text under `visibility: hidden` or `opacity: 0`, and text hidden only from the eye, as for screen readers, counts as rendered.

Scroll depth already left such text out (`cef366a`). The reading ratio still counted it in its denominator (#35), and a list item counted its hidden parts as its own letters and credited them while the visitor saw only the rest (#34).

## Considered options

- **Keeping all letters in the reading ratio's denominator,** so that the ratio says how much of the whole text was read. The ratio then depended on the page's markup: a closed FAQ under the text capped every visitor below the higher milestones, and pages could not be compared.
- **Counting text from the first time it is rendered,** and never leaving it out again. It is simpler, and closing an accordion after reading it would change nothing. But a site with one block for phones and its twin for desktops, as page builders produce, would count both once a phone is turned across the breakpoint, and the reading ratio could not pass about a half.
- **Measuring the nested text elements instead of an element with hidden parts,** so that the rule giving text that is not rendered a height of 0 would cover them. It fails when the visible part is plain text or a button directly in the list item, as in many FAQ lists, and elements would change identity as parts open and close.

## Consequences

- The reading ratio can fall when text opens, as scroll depth can. Milestones already emitted stay emitted, and a summary may carry a lower reading ratio than the one before it.
- A visitor who reads only the part above "Read more" gets a high reading ratio until the rest is shown.
- When a part of a text element opens, the letters already credited stay credited and are placed at the top of the element, and the part that opened starts uncredited. A part that opens above text already read thus gets the credit on the wrong lines, though in the right amount. A part that is hidden and shown again keeps its credit, so no letter is credited twice.
- A part is found to open or close when its text element changes size. Two tab panels of the same height that swap are noticed only at the next measurement, such as when the window changes size.

**2026-12-04:** a text element with no height counts as not rendered too. Text folded to nothing, as under `height: 0; overflow: hidden`, cannot be seen, and an element with no height is never in the zone, so its letters could never be credited. Counted, they held the reading ratio below 1, while scroll depth already left them out. An element whose content is all floated or positioned out of it also has no height, though its text may be visible. It is left out as well, which the maintainer accepted.

**2026-12-04:** text clipped away by an element's `overflow` counts as not rendered too, whether the element holds the text or lies around it, as when an accordion or a "Read more" preview is folded with `max-height`, `height` or `grid-template-rows`, or a teaser is cut with `-webkit-line-clamp` (#36). Partly clipped text counts the share of its height that is not clipped, and a text element's box is cut to the clip. Leaving out only text that is clipped away entirely was rejected: the hidden lines of a preview, and an answer folded inside a list item, would still earn credit unseen, and the clipped part of a box would still lie over the text after it, where the covered-text check would mark the visible text covered. Only clips from top to bottom count, as the maintainer chose, so text clipped away sideways, as in a carousel, still counts. The `overflow` of `<body>` and `<html>` is ignored, because it usually applies to the window, as when a page locks scrolling under a dialog. Text in a box that scrolls on its own is cut to the box when the geometry is measured, and scrolling inside the box is not followed.
