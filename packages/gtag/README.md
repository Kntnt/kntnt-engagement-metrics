# @kntnt/engagement-metrics-gtag

Google Analytics 4 add-on for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). It sends the core's reports to GA4 as events: a milestone when the visitor reaches a reading time, a reading ratio or a scroll depth, and a summary of the reading time each time the page is hidden.

The add-on uses the GA4 that is already on the page. It never loads GA, never sets it up, and never touches consent.

## Installation

The add-on needs the core at version 2.1.0 or later, which tells it when `stop()` or `reset()` ends a page view (see *Choosing the measurement IDs*). npm holds the packages to this through the add-on's peer dependency, but nothing checks the script-tag files: update the core's file and the add-on's file together, to the same release. With an older core's file and configured IDs, the add-on never hears that a single-page app's view has ended, and the events of a view where the page had not loaded the IDs can reach them when the page loads them on a later view.

### Script tags

Load the core's file and the add-on's file, in any order. Neither needs an inline script.

```html
<script src="/js/kntnt-engagement-metrics.min.js" defer></script>
<script src="/js/kntnt-engagement-metrics-gtag.min.js" defer></script>
```

The add-on's tag takes one attribute:

| Attribute | Default | Meaning |
|---|---|---|
| `data-measurement-id` | none: the IDs found on the page | One or more G- measurement IDs, separated by spaces, to send to once the page has loaded them. See [Choosing the measurement IDs](#choosing-the-measurement-ids). |

### ESM

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-gtag
```

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerGtag } from '@kntnt/engagement-metrics-gtag'

const measurer = createMeasurer()
registerGtag(measurer) // or registerGtag(measurer, { measurementIds: ['G-XXXXXXXXXX'] })
measurer.start()
```

`registerGtag()` returns a function that stops the add-on.

## The events

Nothing is sent before the visitor has read for 10 seconds, the core's reporting threshold. Then the milestones already reached are sent at once, and each later one when it is reached.

| Report | Event name | Extra parameter |
|---|---|---|
| Reading time milestone | `read_10s`, `read_30s`, `read_60s`, `read_120s`, `read_300s` | — |
| Reading ratio milestone | `read_25pct`, `read_50pct`, `read_75pct`, `read_90pct` | — |
| Scroll depth milestone | `scroll_25pct`, `scroll_50pct`, `scroll_75pct`, `scroll_100pct` | — |
| Summary, each time the page is hidden | `read_time` | `read_seconds`: the whole seconds of reading time added since the previous summary |

The names above are for the default milestones. A milestone set on the core gets its own name in the same pattern. The core accepts only whole numbers as milestones, because GA4 event names may hold only letters, digits and underscores: a list with a fraction, such as `[10, 2.5]`, logs a warning and leaves the milestones as they were.

Every event also carries the measurement at the moment it was sent, in whole numbers rounded down:

- `reading_time`, in seconds;
- `reading_ratio`, in percent;
- `scroll_depth`, in percent.

Every milestone name matches `^(read|scroll)_(\d+)(s|pct)$`, which gives the metric, the value and the unit. `read_time` has no number, so it never matches.

GA4's Events report shows the event names without any setup. The parameters show only once they are registered.

## Reading time in GA4

Summing `read_seconds` gives the total reading time in whole seconds, however many times the visitor left and came back. To report it, register the parameter as a custom metric:

1. In GA4, go to **Admin** › **Data display** › **Custom definitions**, open the **Custom metrics** tab and click **Create custom metric**.
2. Enter:
   - **Metric name:** `Read seconds`
   - **Event parameter:** `read_seconds`
   - **Unit of measurement:** Seconds
3. Save. The metric fills from the time it is created, not backwards.

For the average reading time per page view, add a calculated metric:

1. In **Custom definitions**, open the **Calculated metrics** tab and click **Create calculated metric**.
2. Enter:
   - **Name:** `Average reading time`
   - **Unit of measurement:** Seconds
   - **Formula:** `{Read seconds} / {Views}`. Pick each metric from the list as you type it, and GA4 adds the braces.
3. Save, and add the metric to a report or an exploration broken down by page.

A view in which nobody read for 10 seconds sends no `read_time`, so it counts as zero in the average. Views of pages without the library count as well, so compare pages that have it.

The other parameters, `reading_time`, `reading_ratio` and `scroll_depth`, can be registered the same way if you want them in reports. They are values at the moment of each event, so do not sum them.

## Choosing the measurement IDs

Under Google Tag Manager, and since November 2026 under Google's own tag snippet as well, an event without `send_to` does not reach GA4. The add-on therefore adds `send_to` with the G- measurement IDs already loaded on the page. It finds them in Google's own globals each time it sends, so GA4 may load after the add-on, for example once the visitor has consented. If it finds none, it sends without `send_to`, which reaches every ID set up with a `config` command on the page.

With `data-measurement-id`, or `measurementIds` in `registerGtag()`, the add-on sends only to the IDs you give, and of them only to those that the page has loaded when it sends. Use it to keep the events away from other IDs on the page.

- **An ID that the page does not load gets nothing.** When an event is sent to an ID that is not loaded, Google's tag loads GA for that ID by itself. On a site that holds GA back until the visitor consents, that would send data for visitors who have not consented. So load every ID you give on the page, with Google's tag or a Tag Manager container.
- **Until one of them is loaded, the events wait,** for example until the visitor consents and the site loads GA. They are sent with the next event, or when the page is hidden. Those still waiting when the page view ends are dropped, and the console says so once. The page view ends when the page is left, and when a single-page app calls `reset()` for a new view, so that a view's events never reach an ID that the page loads on a later view. They are never sent without `send_to` instead, which would reach the IDs you left out.

## How it sends

Each time it sends, the add-on uses what is on the page at that moment:

1. If a global `gtag` function exists, it calls `gtag('event', name, parameters)`. A plugin that replaces `gtag`, as MonsterInsights does for visitors it excludes, therefore decides as it would for any other event.
2. Otherwise it pushes the same command to the data layer, as an `arguments` object, the way Google's snippet does. The data layer is `window.dataLayer`, unless Tag Manager reads exactly one data layer with another name.
3. If neither exists, nothing is sent, and the console says so once. With measurement IDs given, the events wait instead, as [above](#choosing-the-measurement-ids).

A `gtag` that throws is caught, and the console says so once. The add-on never throws into the page.

## Google Tag Manager

**Triggers that fire on every event also fire on these.** Tag Manager sees each event the add-on sends as a data layer event with the same name, `read_30s`, `read_time` and so on. A trigger of the type *Custom Event* with the event name `.*` and regex matching, or any other trigger that matches every event, therefore fires on them too. Exclude them where that matters, for example with the condition *Event does not match RegEx* `^(read|scroll)_\d+(s|pct)$|^read_time$`.

**The manual route.** Use this only if the events do not reach GA4 by themselves, for example because the add-on finds no measurement ID on the page. Check first in GA4's DebugView or Realtime report: if the events already arrive, this route sends each of them a second time.

1. **Variables:** create four variables of the type *Data Layer Variable*, with the names `eventModel.read_seconds`, `eventModel.reading_time`, `eventModel.reading_ratio` and `eventModel.scroll_depth`. Tag Manager keeps the parameters of a gtag event under `eventModel`.
2. **Trigger:** create a trigger of the type *Custom Event*, with the event name `^(read|scroll)_\d+(s|pct)$|^read_time$`, *Use regex matching* on, firing on all custom events.
3. **Tag:** create a tag of the type *Google Analytics: GA4 Event*:
   - **Measurement ID:** your G- ID;
   - **Event Name:** `{{Event}}`;
   - **Event Parameters:** `read_seconds`, `reading_time`, `reading_ratio` and `scroll_depth`, each set to its variable from step 1;
   - **Triggering:** the trigger from step 2.
4. Publish the container.

## GA4's own scroll event

GA4's enhanced measurement has a `scroll` event of its own. It differs from the add-on's scroll depth in three ways:

- **What it measures:** GA4 measures the whole page, header, comments and footer included. Scroll depth here is measured on the text only: the share of the text's letters above the lowest point that has been inside the window. A long footer or comment section does not change it.
- **When it is sent:** GA4 sends one event, when the bottom of the window first reaches 90 % of the page's height. The add-on sends `scroll_25pct` to `scroll_100pct`, from the reporting threshold on.
- **What it says about reading:** neither says the text was read. Reading ratio (`read_25pct` and on) does: it counts only text that has been in the reading zone long enough to be read.

The names differ, so both can be used side by side.

## Documentation

See the [main repository](https://github.com/Kntnt/kntnt-engagement-metrics) for full documentation.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
