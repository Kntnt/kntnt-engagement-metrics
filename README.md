# Kntnt Engagement Metrics

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@kntnt/engagement-metrics)](https://www.npmjs.com/package/@kntnt/engagement-metrics)
[![Size](https://img.shields.io/badge/gzipped-under%205%20KB-brightgreen.svg)](docs/adr/0015-budgets-are-alarms.md)
[![Release](https://img.shields.io/github/v/release/Kntnt/kntnt-engagement-metrics?sort=semver)](https://github.com/Kntnt/kntnt-engagement-metrics/releases/latest)

A small browser library that estimates how long a visitor actually read a page's text, and how much of it. It reports what it finds to Matomo, to Google Analytics 4, or to any tool you connect with a few lines of script. Where your analytics tool sees two page views of the same length, it tells the visitor who read every word from the one who flicked to the bottom and left. It is under 7 KB compressed, has no dependencies, sets no cookie and sends nothing anywhere by itself.

## Description

Kntnt Engagement Metrics runs in the visitor's browser and measures one page view at a time: how long the visitor spent reading the text, how much of it they read, and how far down the text they scrolled. It consists of a core that measures and emits reports, add-ons that pass the reports on to Matomo and GA4, and an overlay that shows the measurement to a developer.

**[Try the live demo](https://kntnt.github.io/kntnt-engagement-metrics/).** It is a long article with the library and its overlay running on it. The overlay shows the reading zone as a blue band, colours the text green as it is credited, and shows the metrics and the latest reports in a panel. Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> to hide or show it.

### Key features

- **Reading, not page views.** For each page view, the library measures the reading time, the share of the text that was read, and how far down the text the visitor scrolled. It measures the text alone, so a long header, a comment section or a large footer changes nothing.
- **Never more than could have been read.** Only text in the middle of the window earns reading time, each letter only once, and only while the visitor is present and not scrolling fast. A tab left open earns at most one window of text, and text under a cookie notice or a fixed header earns nothing.
- **Reports, not a stream of data.** Milestones such as `read 50%` and `scroll 75%` are reported once per page view, and the reading time each time the page is hidden. Nothing is reported before 10 seconds of reading, so a bounce still means that the visitor did not read.
- **Matomo and GA4 out of the box.** The add-ons use the analytics tool already on the page. A few lines of script connect any other tool.
- **Installed without code.** Script tags with `data-` attributes, in any order and without an inline script, or npm packages for a bundler.
- **Small and cheap.** Under 7 KB compressed, no dependencies, no loop, and almost no CPU on a page where nobody does anything. CI measures both on every push to `main`, and stops a change that exceeds either budget.
- **Private by design.** The core makes no network requests, sets no cookies and stores nothing in the browser. Consent stays with the analytics tool.
- **Open to inspection.** The overlay draws the reading zone and the credited text on the page, and its check mode lets you time your own reading against the measurement.
- **Traceable releases.** The packages are published from GitHub Actions with npm provenance, and each release lists the hashes of its files.

### The problem

Analytics tools count page views, and time on page measures how long a page was open, not whether anyone read it. A visitor who flicks to the bottom of an article in three seconds and one who reads every word for five minutes look much the same. An article left open in a background tab looks like a long read, and in some tools the last page of a visit gets no time at all. Scroll tracking, such as GA4's own `scroll` event, says how far down the page someone got, header, comments and footer included, not how much of the text they read. A site that wants to know which texts work, and how far readers get in them, needs a measure of the reading itself.

### How this library helps

The library treats the middle of the window as where reading happens. Text there earns reading time at a set reading speed, letter by letter, while the page is visible, the visitor is present and the visitor is not scrolling fast. Text that has earned its time does not earn it again, so a visitor who walks away is credited with at most one window of text, and covered text earns nothing. From this the library reports milestones of reading time, reading ratio and scroll depth, and a summary of the reading time each time the page is hidden. The add-ons pass the reports on to Matomo or GA4 under fixed, machine-readable names. [What it measures](#what-it-measures) explains the model in full.

### Limitations

- **An estimate.** Nobody knows where on the screen a visitor is looking, so the library estimates how much reading time the visitor could have spent, and never counts more than that. The reading speed is an assumption, 1100 letters per minute by default. Below your readers' pace it keeps the reading time about right but gives too low a reading ratio; above it, it gives too low a reading time. [Reading speed per script](#reading-speed-per-script) explains how to choose it.
- **One reading speed per page.** A page that mixes scripts, such as English and Chinese, gets one rate.
- **The text it is told about.** By default it measures paragraphs, list items, headings, quotes and captions in the article. Text in other elements, such as table cells or code blocks, is not measured unless you add it with the `text` setting.
- **One document.** Text in an iframe is not measured, only the document the library runs in.
- **Recent browsers only.** In a browser older than about two years, the library measures nothing and raises no error.
- **Checked, not studied.** The defaults come from the reading literature and from a rough check with one reader, described under [The rough check](#the-rough-check). They have not been validated in a study.

## Requirements

- **A browser from about the last two years.** The script-tag file checks for `Intl.Segmenter`, `ResizeObserver` and `Element.prototype.checkVisibility` before it starts. In an older browser it measures nothing and raises no error. The analytics tool still counts the visit; only the reading data is missing.
- **An analytics tool for the reports:** Matomo, from its tracking code or a Tag Manager container; Google Analytics 4, from gtag.js or Google Tag Manager; or a few lines of script of your own for any other tool (see [Extending](#extending)).
- **For the npm packages,** a bundler that reads ES modules. The packages include their TypeScript declarations.

## Installation

### Script tags

Put the files on your own server and load them with script tags. Load the core and the add-on for each analytics tool on the page. The order does not matter, and no inline script is needed.

```html
<script src="/js/kntnt-engagement-metrics.min.js" defer></script>
<!-- For Matomo: -->
<script src="/js/kntnt-engagement-metrics-matomo.min.js" defer></script>
<!-- For Google Analytics 4: -->
<script src="/js/kntnt-engagement-metrics-gtag.min.js" defer></script>
```

The core starts by itself once the page has been parsed. The add-ons use the analytics tool already on the page: they never load it and never touch consent. How each add-on sends its events, and how to read them in the tool, is in its own README:

- [Matomo add-on](packages/matomo/README.md)
- [Google Analytics 4 add-on](packages/gtag/README.md)

Settings are `data-` attributes on the core's script tag. All are optional, and they are listed under [Settings](#settings):

```html
<script src="/js/kntnt-engagement-metrics.min.js"
        data-reading-speed="1000"
        data-exclude="table, nav, form, .related, .comments"
        data-scroll-depth-milestones="10 20 30 40 50 60 70 80 90 100"
        defer></script>
```

A setting replaces its default, so `data-exclude` above repeats its default, `table, nav, form`, to keep tables, navigation and forms out of the text. `data-exclude` is matched inside the text root, so a form or a table around the whole article, as on ASP.NET Web Forms pages or pages laid out in tables, leaves nothing out. A page without an `article` or a `main` element needs `data-root`, or such a form or table leaves out all its text.

Load the files as classic scripts, with or without `defer` or `async`, not with `type="module"`: each file reads its settings from its own script tag while it runs.

### Where to get the files

**We recommend self-hosting the files.** A script loaded from a CDN runs with full access to your pages, so you would trust both the CDN and every future release of the package. You can get the files in three ways:

- from the release on [GitHub](https://github.com/Kntnt/kntnt-engagement-metrics/releases), where each release has the four files and `SRI.txt` with their hashes;
- from each npm package's `dist/` directory;
- by building them yourself, as under [Development](#development).

The packages are published only from GitHub Actions, with npm provenance, so that each can be traced to its source. Each release's files are attested too: to check that a file you host is the one the release built under that name, follow [Checking a release's file](docs/ci-and-hooks.md#publishing).

If you load the files from unpkg or jsDelivr instead, pin an exact version, so that a new release cannot change what runs on your site without your choosing it, and give the hash from the release's `SRI.txt` in `integrity`:

```html
<!-- From unpkg -->
<script src="https://unpkg.com/@kntnt/engagement-metrics@2.0.0/dist/kntnt-engagement-metrics.min.js" integrity="sha384-39aNQXJx/CfTKlTp4dF13UgETDu2EmswBiKOU7INnMYuNDQ6sTtKNdLgJFyiZI0/" crossorigin="anonymous" defer></script>
<script src="https://unpkg.com/@kntnt/engagement-metrics-matomo@2.0.0/dist/kntnt-engagement-metrics-matomo.min.js" integrity="sha384-3hXF5+RZiVa7udd8ynsYZeU/vvpjBjEybfA8gvqrGZxZJSsmh8mrBOa/rCjTGa1i" crossorigin="anonymous" defer></script>
<script src="https://unpkg.com/@kntnt/engagement-metrics-gtag@2.0.0/dist/kntnt-engagement-metrics-gtag.min.js" integrity="sha384-OKOzZnzGBuneDVV++PTz+vzjB5GNs9nsFaDU+X2f4U0Zhl8X1UGqXogGFaUd7rqf" crossorigin="anonymous" defer></script>
```

```html
<!-- From jsDelivr -->
<script src="https://cdn.jsdelivr.net/npm/@kntnt/engagement-metrics@2.0.0/dist/kntnt-engagement-metrics.min.js" integrity="sha384-39aNQXJx/CfTKlTp4dF13UgETDu2EmswBiKOU7INnMYuNDQ6sTtKNdLgJFyiZI0/" crossorigin="anonymous" defer></script>
<script src="https://cdn.jsdelivr.net/npm/@kntnt/engagement-metrics-matomo@2.0.0/dist/kntnt-engagement-metrics-matomo.min.js" integrity="sha384-3hXF5+RZiVa7udd8ynsYZeU/vvpjBjEybfA8gvqrGZxZJSsmh8mrBOa/rCjTGa1i" crossorigin="anonymous" defer></script>
<script src="https://cdn.jsdelivr.net/npm/@kntnt/engagement-metrics-gtag@2.0.0/dist/kntnt-engagement-metrics-gtag.min.js" integrity="sha384-OKOzZnzGBuneDVV++PTz+vzjB5GNs9nsFaDU+X2f4U0Zhl8X1UGqXogGFaUd7rqf" crossorigin="anonymous" defer></script>
```

### With a bundler

Install the core and the add-ons you need from npm:

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-matomo
```

Then create a measurer, register the add-ons and start it. The settings have the names in the first column under [Settings](#settings).

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerMatomo } from '@kntnt/engagement-metrics-matomo'

const measurer = createMeasurer({ readingSpeed: 1000 })
registerMatomo(measurer)
measurer.start()
```

### Packages

| Package | npm | What it is |
|---|---|---|
| [`@kntnt/engagement-metrics`](packages/core) | [![npm](https://img.shields.io/npm/v/@kntnt/engagement-metrics)](https://www.npmjs.com/package/@kntnt/engagement-metrics) | The core: measures and emits reports. No dependencies. |
| [`@kntnt/engagement-metrics-matomo`](packages/matomo) | [![npm](https://img.shields.io/npm/v/@kntnt/engagement-metrics-matomo)](https://www.npmjs.com/package/@kntnt/engagement-metrics-matomo) | The add-on for Matomo. |
| [`@kntnt/engagement-metrics-gtag`](packages/gtag) | [![npm](https://img.shields.io/npm/v/@kntnt/engagement-metrics-gtag)](https://www.npmjs.com/package/@kntnt/engagement-metrics-gtag) | The add-on for Google Analytics 4. |
| [`@kntnt/engagement-metrics-overlay`](packages/overlay) | [![npm](https://img.shields.io/npm/v/@kntnt/engagement-metrics-overlay)](https://www.npmjs.com/package/@kntnt/engagement-metrics-overlay) | The overlay, a developer tool. |

Each package also ships its script-tag file, `kntnt-engagement-metrics[-<name>].min.js`, in its `dist/` directory.

### WordPress

On a WordPress site with Matomo, the [Kntnt Engagement Metrics plugin for WordPress](https://github.com/Kntnt/kntnt-engagement-metrics-wp) installs the library for you. It bundles the core and the Matomo add-on, adds their script tags to the post types you choose, has a settings page for the text root, the text to exclude and the reading speed, and keeps both scripts out of the way of LiteSpeed Cache, WP Rocket and Perfmatters.

## Usage

### What it measures

The library measures three things for each page view:

- **Reading time:** the time the visitor is estimated to have spent reading the text, in seconds.
- **Reading ratio:** the share of the text's letters that have earned their reading time.
- **Scroll depth:** how far down the text the visitor has seen, as the share of the text's letters above the lowest point that has been inside the window.

All three are measured on the text alone: by default the paragraphs, list items, headings, quotes and captions of the article, outside its tables, navigation and forms. A reader looks things up in a table rather than reading every cell, skims a table of contents, and fills in a form. A long header, a comment section or a large footer changes none of them. Reading ratio and scroll depth also leave out text that is not rendered, such as a closed accordion or the rest of a story behind "Read more", until it is. Text that is clipped away counts as not rendered, as in an accordion folded with CSS or in a preview that shows only the first lines of a paragraph: only the lines shown count. A line cut short, as one that ends in an ellipsis, counts all its letters. Text out of sight beside the window, or beside a box that clips it, such as the hidden slides of a carousel or a panel that waits to slide in, counts only once more than half of it shows when the library measures the page, which it does when the page loads and when a size on the page changes, and text above the top of the page never counts. Both can therefore fall when such text opens or comes into sight. The reading ratio can fall far, because none of the opened text has earned its reading time yet: if a fifth of a story is shown above "Read more", the reading ratio is 1 once that fifth has earned its time, and falls to about 0.2 when the rest opens. Scroll depth falls only when the opened text, or text it pushes down, ends up below the lowest point that has been inside the window.

#### The reading zone

Nobody knows where on the screen a visitor is looking. So the library does not try to say which paragraphs were read. It estimates how much reading time the visitor could have spent, and never counts more than that.

Only text in the **reading zone** can earn reading time. The zone runs from 10 % to 80 % of the window's height, where the reader in the [rough check](#the-rough-check) started and stopped reading. At the top of the page it reaches the top of the window, and at the bottom of the page it reaches the bottom, so that a title at the very top and the last lines at the very bottom can be read too.

Text is measured in **letters**: letters and digits, but not spaces or punctuation. Each letter earns its reading time once, at the **reading speed**, which is 1100 letters per minute by default. Within the zone, the time goes to the text that has not yet earned it, from the top down. Text that has earned its time is **credited**.

#### When the clock runs

Reading time is the time a **clock** has run. The clock runs only while all of these hold:

- the page is visible;
- the visitor is present: the window has focus, or the visitor has used the page since it lost focus;
- the visitor is not scrolling fast, that is at 400 pixels per second or more. The clock starts again half a second after the last fast scroll. Slow scrolling does not stop it, because many people read while they scroll slowly, and neither do most of the short flicks with which people move the text up on a phone;
- the zone holds text that has not yet been credited.

The last rule is the cap. When all the text in the zone has been credited, the clock stops until new text enters the zone. A visitor who opens an article and walks away is credited with at most one zone of text, about 20 to 50 seconds depending on the screen, not with the whole article. There is no idle timeout: a visitor who sits still is not assumed to be gone.

The cap is cautious on purpose. A reader who is slower than the reading speed is under-counted, which is better than an inflated number.

#### Covered text

Text under something else on the page cannot be read, so it earns nothing. Examples are a fixed header the text slides under, a banner at the bottom of the window, a cookie notice and a pop-up. The library asks the browser what is on top at points down the middle of the text in the zone. It checks when a scroll ends, when the window changes size, and every three seconds while the clock runs or while covered text is all that stops it.

### Settings

| Setting | Data attribute | Default | Meaning |
|---|---|---|---|
| `root` | `data-root` | `null` | CSS selector for the text root, the part of the page that holds the text. `null` means the first `article`, else the first `main`, else `body`. A selector that matches nothing falls back to `body` with a warning. |
| `text` | `data-text` | `'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption'` | CSS selector for the text, matched inside the text root. |
| `exclude` | `data-exclude` | `'table, nav, form'` | CSS selector, matched inside the text root as `text` is. Text that matches it, or lies inside an element that matches it, is not measured, whether it is a text element or a part of one. The text root and what lies around it leave nothing out, so a form around the whole page does not. An element whose letters all match it is not text. A site's own value replaces the default, so it repeats `table, nav, form` to keep them left out. |
| `readingSpeed` | `data-reading-speed` | `1100` | Letters per minute. At least 1. See [Reading speed per script](#reading-speed-per-script). |
| `readingZone` | `data-reading-zone` | `[0.1, 0.8]` | The reading zone's top and bottom, as shares of the window's height from 0 at the top to 1 at the bottom. The zone must be at least 0.1 high. |
| `scrollSpeed` | `data-scroll-speed` | `400` | Pixels per second at or above which scrolling is fast and stops the clock. |
| `scrollAverage` | `data-scroll-average` | `200` | Milliseconds over which the scroll speed is averaged. |
| `scrollRelease` | `data-scroll-release` | `500` | Milliseconds after the last fast scroll before the clock may run again. |
| `coverageInterval` | `data-coverage-interval` | `3000` | Milliseconds between checks for covered text while the clock runs, or while covered text is all that stops it. At least 1000. |
| `reportingThreshold` | `data-reporting-threshold` | `10` | Seconds of reading time before anything is reported. |
| `readingTimeMilestones` | `data-reading-time-milestones` | `[10, 30, 60, 120, 300]` | Seconds. |
| `readingRatioMilestones` | `data-reading-ratio-milestones` | `[25, 50, 75, 90]` | Percent. |
| `scrollDepthMilestones` | `data-scroll-depth-milestones` | `[25, 50, 75, 100]` | Percent. |
| `observe` | `data-observe` | `false` | Find the text again by itself when text is added inside the text root. Off by default, because ads and other scripts change some pages all the time. |

How to write the attributes:

- **Numbers** are decimal numbers, such as `1000` or `0.5`.
- **Milestones** are whole numbers separated by spaces, such as `data-scroll-depth-milestones="10 20 30 40 50 60 70 80 90 100"`. Percentages are at most 100.
- **The reading zone** is its top and bottom separated by a space, such as `data-reading-zone="0.1 0.8"`.
- **A boolean** is true when the attribute is present with no value or the value `true`.
- **`data-start="manual"`** creates the measurer without starting it, so that a script of your own can start it with `KntntEngagementMetrics.measurer.start()`.

An invalid value logs one warning in the console and keeps the default. Nothing throws, because values often come from CMS settings.

### Reading speed per script

The default, 1100 letters per minute, is the rate for English: Brysbaert (2019) found that adults read English non-fiction silently at 238 words per minute, with 4.6 letters per word. It also fits other languages in Latin, Cyrillic and Greek script within about 20 %, which is no more than the difference between readers.

Other scripts are read at other rates per letter. The reading speed is one number per page, so a site in another script sets it with `data-reading-speed`. These are typical rates, in letters per minute as the library counts them, without spaces and punctuation:

| Script or language | Letters per minute, approx. | Basis |
|---|---|---|
| English (the default) | 1100 | [Brysbaert 2019](https://doi.org/10.1016/j.jml.2019.104047): 238 words per minute × 4.6 letters |
| Other languages in Latin, Cyrillic or Greek script | 1000–1300, within ±20 % of English | MECO ([2022](https://doi.org/10.3758/s13428-021-01772-6), [2025](https://doi.org/10.1038/s41597-025-05453-3)): Russian 1.16 and Greek 0.93 × English |
| Swedish | 1000 | Brysbaert's data: 218 words per minute × 4.61 letters |
| Hebrew | 850–1050 | MECO: 0.77 × English; Brysbaert: 224 words per minute |
| Arabic | 850 | Brysbaert: 181 words per minute × 4.7 letters |
| Korean | 650 syllable blocks | MECO: 0.61 × English |
| Japanese | 650 characters | [Kobayashi & Kawashima 2018](https://doi.org/10.3169/itej.72.J154) |
| Chinese | 400–480 characters | MECO: simplified 0.44 and traditional 0.35 × English; Brysbaert: about 390 |
| Hindi (Devanagari) | 220–300 | MECO: 0.20–0.28 × English. Browsers with Unicode data older than 15.1 count Devanagari letters differently |
| Thai | no reliable figure | — |

Reading on a screen and on paper do not differ enough to matter here ([Clinton 2019](https://doi.org/10.1111/1467-9817.12269)).

A page that mixes scripts gets one rate: choose the one for most of its text.

These rates are averages over many readers and texts, and your readers may well be faster. In the [rough check](#the-rough-check), a reader who considers himself slow read Swedish at about 1400 letters per minute, 40 % above the table. A rate below your readers' pace keeps the reading time about right, but the reading ratio comes out too low. A rate above it stops the clock too early, and the reading time comes out too low. The library counts too little rather than too much, but by how much depends on the rate.

What fits depends on your audience and your texts. Practised readers of plain text, such as a newspaper's, read considerably faster than the table, and unpractised readers of complex text read slower. Test it yourself: load the overlay in check mode on a few of your own articles, read them as your readers would, and compare the reading ratio with how much you actually read.

You can also estimate your readers' pace from the reports you already collect. A visitor who reads the whole text faster than the reading speed keeps the clock running all the time, but letters are credited only at the reading speed. The reading ratio at the end is therefore about the reading speed divided by the visitor's pace, and the reading speed divided by the final reading ratio estimates the pace. At 1100 letters per minute, a final reading ratio of 75 % suggests about 1470. In the rough check, this estimate came out 2–14 % above the reader's real pace.

- **In GA4,** take the page views that reached `scroll_100pct`, and the `reading_ratio` of the last `read_time` event in each. The parameter must first be registered, as the [GA4 add-on's README](packages/gtag/README.md) describes. Look at the median or the most common value, not the average: visitors who skimmed to the end have low ratios, which make your readers seem faster than they are. Visitors slower than the reading speed end near 100 % and show only that the rate is not too high.
- **In Matomo,** only the reading ratio milestones are reported, so the estimate is coarser. If most page views with `scroll 100%` reach `read 75%` but not `read 90%`, your readers' pace is about 1.1 to 1.3 times the reading speed.

### Reports

The library reports what it measures as **reports**, of two kinds: milestones and summaries.

**Nothing is reported before the reporting threshold,** 10 seconds of reading time by default. In Matomo every event counts as an interaction, so without the threshold hardly any visit would be a bounce. With it, a bounce still means that the visitor did not read. When the threshold is reached, every milestone already reached is reported at once.

**A milestone** is reported once per page view, when a metric first reaches it. The defaults are:

- reading time: 10, 30, 60, 120 and 300 seconds;
- reading ratio: 25, 50, 75 and 90 %;
- scroll depth: 25, 50, 75 and 100 %.

Reading ratio stops at 90 %, because a reader who is faster than the reading speed rarely gives the last lines their full time. Scroll depth is measured exactly and can reach 100 %.

**A summary** is reported each time the page is hidden, for example when the visitor switches tabs or leaves, if at least one whole second of reading time has been added since the previous summary. It carries those whole seconds. Summed, the summaries of a page view give its reading time, even when the visitor leaves and comes back.

#### Names in Matomo and GA4

The add-ons send each report as one event, named after one pattern: a word for the metric, then the value, then the unit. The default milestones give these names:

| Report | Matomo action, in the category `Reading` | GA4 event name |
|---|---|---|
| Reading time milestone | `read 10s`, `read 30s`, `read 60s`, `read 120s`, `read 300s` | `read_10s`, `read_30s`, `read_60s`, `read_120s`, `read_300s` |
| Reading ratio milestone | `read 25%`, `read 50%`, `read 75%`, `read 90%` | `read_25pct`, `read_50pct`, `read_75pct`, `read_90pct` |
| Scroll depth milestone | `scroll 25%`, `scroll 50%`, `scroll 75%`, `scroll 100%` | `scroll_25pct`, `scroll_50pct`, `scroll_75pct`, `scroll_100pct` |
| Summary | `read time`, with the added seconds as the event value | `read_time`, with the added seconds in the parameter `read_seconds` |

In Matomo the event name is the page's title, so the events can be broken down by article. In GA4 every event also carries `reading_time` in seconds, and `reading_ratio` and `scroll_depth` in percent, as whole numbers rounded down. One regular expression parses every milestone: `^(read|scroll) (\d+)(s|%)$` in Matomo and `^(read|scroll)_(\d+)(s|pct)$` in GA4.

How to read the events in each tool, such as the average reading time per page view, is in the [Matomo add-on's README](packages/matomo/README.md#reading-the-reports) and the [GA4 add-on's README](packages/gtag/README.md#reading-time-in-ga4).

### Privacy

- **The core sends nothing.** It makes no network requests, sets no cookies and stores nothing in the browser. What it observes, the page's visibility, focus and scrolling, stays in the page as a handful of numbers. It counts the letters of the text, and no text leaves the page.
- **Only numbers and the page title reach the analytics tool.** The add-ons send the names and numbers above, and Matomo gets the page title as the event name. The analytics tool adds what it adds to any event, such as the page's address, under its own settings.
- **Consent is left to the analytics tool.** The add-ons never load the tool and never call a consent function. The Matomo add-on waits until Matomo has applied its settings, consent among them. The GA4 add-on sends only to measurement IDs that are already on the page, so it never makes Google load GA for a visitor who has not consented, unless you give it an ID that the page does not load, which its README warns against.

### The overlay

The overlay is a developer tool that shows the measurement on the page. Never load it in production. It has two modes:

- **Inspect mode** draws the reading zone, covered text and credited text over the page, and shows the metrics, the clock and the latest reports in a panel, with sliders for the reading speed, the zone's top and bottom, and the scroll speed. The [live demo](https://kntnt.github.io/kntnt-engagement-metrics/) uses it.
- **Check mode** shows only a start and stop button, for timing your own reading against the measurement.

How to load it and choose the mode is in [its README](packages/overlay/README.md).

## Frequently asked questions (FAQ)

#### Why does my own visit report nothing?

Nothing is reported before 10 seconds of reading time, and the clock runs only while the page is visible, the visitor is present and text in the reading zone is still uncredited. Read for a while without scrolling fast, then switch tabs to send a summary. To watch the measurement as it happens, load the [overlay](#the-overlay).

#### I read the whole text. Why is the reading ratio only 70 %?

You read faster than the reading speed. Letters are credited only at the reading speed, so a fast reader moves on before the text in the zone has earned its time. [Reading speed per script](#reading-speed-per-script) explains how to choose a rate that fits your readers, and how to estimate their pace from the reports.

#### Does the library need the visitor's consent?

The library sets no cookies, stores nothing in the browser and sends nothing by itself, so it adds nothing for a consent tool to manage. What reaches your analytics tool goes through that tool, under its consent settings: the add-ons never load the tool and never call a consent function. Whether your setup needs consent is for you to judge.

#### Will it slow my pages down?

The core is under 7 KB compressed. It runs no loop, keeps at most one timer, and does nothing while the page is hidden. On a test article where nobody does anything for 30 seconds, it may use at most 11 ms more CPU than the same page without it. CI measures both on every push to `main`, and stops a change that exceeds the CPU limit, as described in [ADR-0015](docs/adr/0015-budgets-are-alarms.md).

#### Does it work in a single-page app?

Yes. Call `measurer.reset()` when the app shows a new view. It reports a summary for the old view and starts a new page view, with every milestone re-armed.

#### What about text that appears later, such as an accordion or more articles?

Text that is not shown counts once it is shown, without any setting: a closed accordion, the answers in a list of questions, a hidden tab, the rest of a story behind "Read more". This holds also when the text is folded away with CSS, by a container with `max-height`, `height` or `grid-template-rows` and `overflow: hidden`, and for the lines that a preview or `-webkit-line-clamp` cuts off. A line cut short with `text-overflow: ellipsis` counts all its letters, though only the start of it shows. Folded text earns nothing, and the text after it is not taken to be covered by it. This holds also for a part of a paragraph or list item whose other text is shown, such as an answer in the same list item as its question. Until it is shown, such text is left out of the reading ratio as well, so a closed list of questions below the article does not keep readers below the higher milestones. When it opens, the reading ratio falls, by as much as the opened text's share of all the text shown, and it rises again as the opened text is credited. Milestones already reported are not reported again. A visitor who reads only the text above "Read more" thus has a high reading ratio until the rest is shown. Text that has been credited stays credited when it is hidden and shown again, and does not earn its reading time twice. The library notices text opening or closing when the size of the text changes, so two tab panels of the same height that swap are noticed only the next time the page changes size, such as when the window is resized. A slide of a carousel, or a panel that slides in from beside the window, counts once more than half of it is in sight when the library next measures the page, such as when the window is resized: a carousel counts the slide that showed when the page was last measured. Nobody reads a carousel, which holds little text, so the library does not follow its slides. A slide that is read, moved away and brought back keeps its credit. Text added to the page later is found by `measurer.rescan()`, or by itself with the `observe` setting.

#### Does it work when the page scrolls in a box of its own, or with a smooth-scroll library?

With a smooth-scroll library that lets the window scroll, yes. GSAP's ScrollSmoother, for one, holds the page's content in a fixed box and moves it as the window scrolls, and the library measures all the text and follows the window's scroll as on any other page. The library does not follow scrolling inside a box, though. On a page built as an app shell, whose text scrolls in a box of its own while the window stands still, all the text counts, but only the text in the window when the page loaded or last changed size can earn reading time, so the reading ratio and scroll depth stay low. A box that scrolls on its own and holds only some of the text, or is less than half the window high, counts only the text it showed at that time.

#### Can I send the reports to Plausible or another tool?

Yes, with a few lines of script. See [Listening for the reports yourself](#listening-for-the-reports-yourself).

## Questions, bugs, and feature requests

Found a bug, have a question, or want to request a feature? Please [open an issue](https://github.com/Kntnt/kntnt-engagement-metrics/issues), and search the existing issues first to avoid duplicates. A question about the WordPress plugin belongs in [its issues](https://github.com/Kntnt/kntnt-engagement-metrics-wp/issues).

A security vulnerability does not belong in an issue. Report it privately, as [`SECURITY.md`](SECURITY.md) describes, which also says which versions get security fixes.

## Extending

### Listening for the reports yourself

Every report is also dispatched on `document` as a DOM event, after the receivers registered with `subscribe()` have had it:

| DOM event | `detail` |
|---|---|
| `kntnt-engagement-metrics:milestone` | `{ type: 'milestone', metric, value, metrics }` |
| `kntnt-engagement-metrics:summary` | `{ type: 'summary', addedReadingTime, metrics }` |

- `type` is `milestone` or `summary`.
- `metric` is `readingTime`, `readingRatio` or `scrollDepth`.
- `value` is the milestone as configured: seconds for reading time, percent otherwise.
- `addedReadingTime` is the whole seconds added since the previous summary, at least 1.
- `metrics` holds the metrics at that moment: `readingTime` in seconds, and `readingRatio` and `scrollDepth` from 0 to 1.

When `stop()` or `reset()` ends a page view, the core then dispatches `kntnt-engagement-metrics:end` on `document`, with no detail, after the page view's last report and before the call returns. A listener that holds reports until its tool is ready can send or drop them then, as when the page is left.

With the DOM events, a few lines send the reports to any tool. This example sends them to Plausible, with the same names as in Matomo:

```html
<script>
  document.addEventListener('kntnt-engagement-metrics:milestone', (e) => {
    const r = e.detail
    const unit = r.metric === 'readingTime' ? 's' : '%'
    const word = r.metric === 'scrollDepth' ? 'scroll' : 'read'
    window.plausible?.(`${word} ${r.value}${unit}`)
  })
  document.addEventListener('kntnt-engagement-metrics:summary', (e) => {
    window.plausible?.('read time', { props: { seconds: e.detail.addedReadingTime } })
  })
</script>
```

On a site with a strict Content Security Policy, put the same code in a file of its own. [The add-on development guide](docs/addon-development.md) covers the rules every add-on follows.

### The measurer

The script tag puts one global on the page, `window.KntntEngagementMetrics`. It holds `version`, `createMeasurer` and the `measurer` the script tag created. With a bundler, `createMeasurer()` returns a measurer that you start yourself.

```js
const { measurer } = window.KntntEngagementMetrics

// The metrics as they are now.
console.log(measurer.getMetrics())

// Every report from now on, as it is emitted.
measurer.subscribe((report) => console.log(report))
```

| Member | What it does |
|---|---|
| `start()` | Starts a page view. Does nothing if one is already running. |
| `stop()` | Ends the page view: reports a summary of any unreported reading time, then removes every listener, observer and timer. |
| `reset()` | Ends the page view and starts a new one, which finds the text again and reports every milestone anew. Call it when a single-page app shows a new view. |
| `rescan()` | Finds the text again within the same page view. Text that is still on the page keeps its credit. Call it after adding text, or set `observe`. |
| `configure(settings)` | Changes settings while the measurer runs. They are checked as at creation. |
| `subscribe(receiver)` | Calls `receiver` with every report. Returns a function that stops it. A receiver that throws affects neither the others nor the measurement. |
| `getMetrics()` | Returns `{ readingTime, readingRatio, scrollDepth }` as they are now. |
| `inspect()` | Returns a detailed snapshot for the overlay. Its shape may change in any release. |
| `isRunning` | True while a page view is running. |

The full contracts are in [`docs/api-contracts.md`](docs/api-contracts.md).

## Development

The project uses [Bun](https://bun.sh/), in the version in `.bun-version`, for packages, building, tests and scripts.

### Build from source

```bash
git clone https://github.com/Kntnt/kntnt-engagement-metrics.git
cd kntnt-engagement-metrics
bun install
bun run build
```

The built script-tag files are:

- `packages/core/dist/kntnt-engagement-metrics.min.js`
- `packages/matomo/dist/kntnt-engagement-metrics-matomo.min.js`
- `packages/gtag/dist/kntnt-engagement-metrics-gtag.min.js`
- `packages/overlay/dist/kntnt-engagement-metrics-overlay.min.js`

### Run tests

```bash
bun test             # Unit and component tests
bun run test:e2e     # End-to-end tests in Chromium (Playwright)
bun run lint         # Lint with Biome
bun run typecheck    # Type-check with TypeScript
bun run budget       # The size and CPU budgets
```

CI runs all of them on every push to `main` and every pull request. [`docs/testing-strategy.md`](docs/testing-strategy.md) describes the tests and the budgets.

### Run the demo locally

Build the project, then open `demo.html` in your browser:

```bash
bun run build
open demo.html  # or double-click the file
```

### The rough check

The reading speed, the reading zone and the scroll thresholds are starting values, taken from the literature and from the library's first version in 2018. Before 2.0.0 was released they got a rough check ([ADR-0014](docs/adr/0014-rough-check-not-a-study.md)). It is not a study: one reader, the maintainer, read six texts.

**Method.** He read six Swedish Wikipedia articles of 1900 to 8800 letters, three on a desktop computer and three others on a phone. They were measured at 1000 letters per minute, the rate for Swedish in the table above. Only the overlay's start and stop button was in view: he pressed start, read as he normally would, and pressed stop. He read every text to the end. On the phone, a log of his scrolling made it possible to replay the last reading with other settings. The pages are on the demo site, under [rough-check](https://kntnt.github.io/kntnt-engagement-metrics/rough-check/), and anyone can use them the same way. For readers of English there is a second set of six, [news stories and features from Voice of America](https://kntnt.github.io/kntnt-engagement-metrics/rough-check/en/), measured at the default 1100 letters per minute.

**Results.** The measured reading time was never higher than the time he actually spent:

| Text | Device | Time spent | Reading time | Reading ratio | His pace, letters per minute |
|---|---|---|---|---|---|
| Voynichmanuskriptet | desktop | 110 s | 108 s (98 %) | 72 % | 1360 |
| Lavar | desktop | 170 s | 163 s (96 %) | 70 % | 1370 |
| Kakapo | desktop | 363 s | 341 s (94 %) | 64 % | 1460 |
| Halleys komet | phone | 73 s | 64 s (88 %) | 55 % | 1600 |
| Krakatau | phone | 217 s | 204 s (94 %) | 67 % | 1400 |
| Europeisk ål | phone | 381 s | 349 s (92 %) | 76 % | 1200 |

**What changed.**

- **The scroll speed.** On the phone he read for 10 to 27 seconds at a time, then flicked a third to half a screen up, at several hundred pixels per second. The scroll speed from the 2018 code, 50 px/s, stopped the clock on every flick: replaying the log, that accounted for 31 of the 32 seconds the measurement missed. The default `scrollSpeed` was raised to 400 px/s, at which the same log leaves the clock running 98 % of the time instead of 92 %. Skimming, at 1000 px/s and more, still stops it.
- **The reading zone.** He noted that he starts reading near the top of the window, above where the zone began. To find out where, the test pages got a ruler: two lines across the window that the reader drags to where he starts and stops reading before he scrolls. Add `?ruler` to a page's address to use it. He marked 9.8 % and 80.2 % of the window's height on the desktop (1280×1297 pixels), and 9.6 % and 79.7 % on the phone (402×798). The default zone was therefore moved from the middle two thirds of the window, from 1/6 to 5/6 of its height, to the band from 10 % to 80 %, and `readingZone` became the zone's top and bottom instead of its centred share. Because he read faster than the rate, the zone always held text that had not been credited, so its position made no difference to the results in the table.

**What did not change.**

- **The reading speed.** He read at about 1400 letters per minute, although he considers himself a slow reader and found the texts hard, with many scientific names. At 1000 letters per minute the reading ratio was therefore 55–76 % although he read everything. A reader faster than the rate is under-counted by design ([ADR-0002](docs/adr/0002-reading-zone-caps-reading-time.md)), and one reader does not outweigh the averages in the table, so the rates stay. [Reading speed per script](#reading-speed-per-script) says how to find one for your readers.

### Technical documentation

The specification is in [`docs/`](docs): the [architecture](docs/architecture.md), the [algorithm](docs/algorithm.md) and the [API contracts](docs/api-contracts.md), with the decisions behind them in [`docs/adr/`](docs/adr) and the terms in [`GLOSSARY.md`](GLOSSARY.md). The [add-on development guide](docs/addon-development.md) explains how to write an add-on for another tool. The [threat model](docs/security.md) says what the library protects, against whom, and how a security finding is graded. The guide for AI coding agents is [`AGENTS.md`](AGENTS.md).

## How you can contribute

Contributions are welcome, large or small: report a bug, suggest an improvement, or send a pull request with a fix, an add-on or better documentation. [`CONTRIBUTING.md`](CONTRIBUTING.md) describes the setup, the quality gates a change must pass, and how to open a pull request.

## License

[MIT](LICENSE) — Copyright (c) 2026 Kntnt Sweden AB

The library is used at your own risk, with no promise of support.

The texts on the rough check's pages, in `rough-check/`, are not covered by the MIT licence. The Swedish ones come from Wikipedia and may be used under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The English ones were written by journalists at Voice of America and are in the public domain. Each page names its source, its authors and how the text was changed.

## Changelog

All notable changes are recorded in [`CHANGELOG.md`](CHANGELOG.md), which follows [Keep a Changelog](https://keepachangelog.com/) and [Semantic Versioning](https://semver.org/). Each release is also on the [GitHub releases page](https://github.com/Kntnt/kntnt-engagement-metrics/releases).
