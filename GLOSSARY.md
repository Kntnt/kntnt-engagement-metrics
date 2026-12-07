# Kntnt Engagement Metrics

A browser library that estimates how much of a page's text a visitor actually read, and reports it to an analytics tool such as Matomo or GA4.

## Measurement

**Text**:
The elements whose letters are measured. By default these are the paragraphs, list items, headings, quotes and captions in the text root, outside the tables, navigation and forms in it. Only rendered letters count, so a closed accordion, even one inside a list item or one folded away with CSS, is left out while it is closed. Text clipped away from top to bottom by an element's `overflow`, such as the hidden lines of a "Read more" preview, is not rendered. Nor is text out of sight beside the window, or beside a box that clips it, such as the hidden slides of a carousel, until more than half of it shows, nor text above the top of the page. The hidden end of a line cut short with an ellipsis counts as rendered. Whether text shows is decided when the page's layout is measured, at load and when a size changes, so a slide that comes into sight counts from the next measurement.
_Avoid_: content, content elements, paragraphs

**Text root**:
The part of the page that holds the text. By default it is the article.
_Avoid_: container, content area

**Letter**:
The unit text is measured in: a grapheme cluster that begins with a letter or a digit. Spaces and punctuation are not letters.
_Avoid_: character, char

**Reading speed**:
The number of letters per minute the visitor is assumed to read.
_Avoid_: reading rate, words per minute, cpm

**Reading zone**:
The part of the window where text can earn reading time. By default it runs from 10 % to 80 % of the window's height, and it reaches an edge where the page cannot scroll further. Where all the text is in a box that stands in for the window, as in an app shell, the zone ends at that box's edges. Covered text is not in it.
_Avoid_: viewport, reading area, attention zone

**Covered text**:
Text under something else on the page, such as a fixed header, a banner or a pop-up. It is not visible and earns no reading time.
_Avoid_: hidden text (hidden means not displayed at all)

**Credited**:
Said of a letter that has earned its reading time. A letter is credited at most once, even if it is hidden and shown again.
_Avoid_: read, consumed, finished

**Clock**:
What accumulates reading time. It runs only while the visitor is present, is not scrolling fast, and has uncredited text in the reading zone.
_Avoid_: timer, tick

**Present**:
The visitor is present while the page is visible and the window either has focus or has been used by the visitor since it lost focus.
_Avoid_: active, engaged, idle (as its opposite)

**Fast scroll**:
Scrolling at or above the scroll speed threshold. It stops the clock. Slow scrolling does not.
_Avoid_: scanning, active scrolling

**Reading time**:
The estimated time the visitor spent reading the text, in seconds. It is the time the clock has run.
_Avoid_: time on page, engaged time, dwell time, attention time

**Reading ratio**:
The share of the text's letters that have been credited. Like scroll depth, it leaves out text that is not rendered, such as a closed accordion, until it is.
_Avoid_: read depth, completion, reading progress

**Scroll depth**:
How far down the text the visitor has seen, as the share of the text's letters above the lowest point that has been inside the window. The page's header and footer do not affect it, and text that is not rendered, such as a closed accordion, is left out until it is.
_Avoid_: scanning ratio, scanning depth, scroll percentage (GA4's `scroll` event measures the whole page)

## Reporting

**Page view**:
One measurement of one page, from start until the page is left, stopped or reset.
_Avoid_: visit, session (these belong to the analytics tool)

**Reporting threshold**:
The reading time before which nothing is reported, 10 seconds by default.
_Avoid_: bounce threshold, engagement threshold

**Milestone**:
A value of reading time, reading ratio or scroll depth that is reported once per page view when it is reached.
_Avoid_: threshold, goal, checkpoint

**Summary**:
The report made each time the page is hidden. It carries the reading time added since the previous summary.
_Avoid_: final event, beacon, heartbeat

**Report**:
A milestone or a summary as the core emits it.
_Avoid_: event (an event is what an add-on sends to its analytics tool), notification

## Packages

**Core**:
The package that measures and emits reports.
_Avoid_: engine, library (the library is all the packages together)

**Add-on**:
A package that receives the core's reports and passes them on, for example to Matomo or GA4.
_Avoid_: plugin, adapter, extension, listener, integration

**Overlay**:
A developer tool that shows the measurement on the page. It is never used in production. It has an inspect mode and a check mode.
_Avoid_: HUD (the HUD is one part of the overlay), debugger, visualiser

**Rough check**:
The comparison before release of measured and actual reading by a few people, using the overlay's check mode. It is not a study.
_Avoid_: validation study, calibration
