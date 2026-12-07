# @kntnt/engagement-metrics-matomo

Matomo add-on for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). It sends the core's reports to the Matomo already on the page, as events. What the core measures, and all its settings, are in the [main README](https://github.com/Kntnt/kntnt-engagement-metrics#readme).

## Installation

The add-on needs the core at version 2.1.0 or later, which tells it when `stop()` or `reset()` ends a page view (see *When the events are sent*). npm holds the packages to this through the add-on's peer dependency, but nothing checks the script-tag files: update the core's file and the add-on's file together, to the same release. With an older core's file, the add-on never hears that a single-page app's view has ended, and the reports of a view where Matomo was not ready can reach a Matomo that becomes ready on a later view, with the earlier view's title.

### Script tags

Load the core's file and the add-on's file. Their order does not matter, because the add-on listens for the core's DOM events. The add-on's file takes no attributes.

```html
<script src="kntnt-engagement-metrics.min.js" defer></script>
<script src="kntnt-engagement-metrics-matomo.min.js" defer></script>
```

Install Matomo as usual, with its tracking code or a Tag Manager container.

### ESM

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-matomo
```

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerMatomo } from '@kntnt/engagement-metrics-matomo'

const measurer = createMeasurer()
const unregister = registerMatomo(measurer)
measurer.start()
```

`registerMatomo()` returns a function that stops the add-on.

## The events

Every report becomes one Matomo event. Its category is `Reading`, and its name is the page's title, so the events can be broken down by article.

| Report | Action | Value |
|---|---|---|
| Reading time milestone | `read 10s`, `read 30s`, `read 60s`, `read 120s`, `read 300s` | none |
| Reading ratio milestone | `read 25%`, `read 50%`, `read 75%`, `read 90%` | none |
| Scroll depth milestone | `scroll 25%`, `scroll 50%`, `scroll 75%`, `scroll 100%` | none |
| Summary | `read time` | the seconds of reading time added since the previous summary |

The milestones shown are the defaults. Each milestone is sent at most once per page view. One regular expression parses every milestone action: `^(read|scroll) (\d+)(s|%)$`.

Nothing is sent before 10 seconds of reading time. Matomo counts every event as an interaction, so without this rule hardly any visit would be a bounce. With it, a bounce still means that the visitor did not read.

No custom dimensions are used, so there is nothing to set up in Matomo.

## When the events are sent

The add-on sends an event only once Matomo has loaded and applied its settings: when `Matomo.initialized` is true and at least one async tracker exists. Under Matomo Tag Manager, events pushed earlier would run before the container's settings, consent among them, apply.

- **Until Matomo is ready,** reports wait in the add-on. They are sent, in order, with the next report after Matomo is ready, or when the page is hidden.
- **If Matomo never becomes ready,** for example because it is blocked or not installed, the waiting reports are dropped when the page view ends, and one warning in the console says so. The page view ends when the page is left, and when a single-page app calls `reset()` for a new view, so that a view's reports never reach a Matomo that becomes ready on a later view.
- **The add-on never loads Matomo,** never creates a tracker and never calls a consent function. Consent is left to Matomo and its Tag Manager.

## Matomo Tag Manager

### Register As Default Tracker

Tag Manager passes the add-on's events on to Matomo only when the setting **Register As Default Tracker** is on. It is on by default, and has been since 2019. To check it:

1. In Matomo, go to **Tag Manager** › **Variables**.
2. Open the Matomo Configuration variable that your **Matomo Analytics** tag uses.
3. Check that **Register As Default Tracker** is on.
4. If you changed it, publish the container.

If the setting is off, no async tracker exists. The add-on then waits and warns when the page view ends.

### The manual route

If the setting has to stay off, leave out the add-on and send the reports through Tag Manager yourself. Put these lines on the page, or in a file of their own on a site with a strict CSP. They give the events the same actions as the add-on does.

```html
<script>
  window._mtm = window._mtm || []
  document.addEventListener('kntnt-engagement-metrics:milestone', (event) => {
    const { metric, value } = event.detail
    const word = metric === 'scrollDepth' ? 'scroll' : 'read'
    const unit = metric === 'readingTime' ? 's' : '%'
    window._mtm.push({ event: 'kntnt-reading-milestone', kntntReadingAction: `${word} ${value}${unit}` })
  })
  document.addEventListener('kntnt-engagement-metrics:summary', (event) => {
    window._mtm.push({ event: 'kntnt-reading-summary', kntntReadingSeconds: event.detail.addedReadingTime })
  })
</script>
```

Then, in **Tag Manager**:

1. **Variables:** create two variables of the type **Data-Layer**:
   - `KntntReadingAction`, with the **Data Layer Variable Name** `kntntReadingAction`;
   - `KntntReadingSeconds`, with the **Data Layer Variable Name** `kntntReadingSeconds`.
2. **Triggers:** create two triggers of the type **Custom Event**, one with the **Event Name** `kntnt-reading-milestone` and one with `kntnt-reading-summary`.
3. **Tags:** create two tags of the type **Matomo Analytics**, with your Matomo Configuration variable and the **Tracking Type** **Event**:
   - for the milestones: **Event Category** `Reading`, **Event Action** `{{KntntReadingAction}}`, **Event Name** `{{PageTitle}}`, fired by the `kntnt-reading-milestone` trigger;
   - for the summaries: **Event Category** `Reading`, **Event Action** `read time`, **Event Name** `{{PageTitle}}`, **Event Value** `{{KntntReadingSeconds}}`, fired by the `kntnt-reading-summary` trigger.
4. Publish the container.

## Reading the reports

The events are under **Behaviour** › **Events**, in the category `Reading`.

- **Average reading time:** divide the total event value of the action `read time` by the number of page views. Do not use Matomo's average event value: a page view sends a summary each time the page is hidden, and none at all if the visitor read for less than 10 seconds, so that average is per summary, not per page view.
- **How many read how far:** each milestone is sent once per page view, so the number of `read 50%` events divided by the number of page views is the share of page views in which half the text was read.
- **Per article:** the event name is the page's title. Break the events down by event name, and divide by the page views of the same title under **Behaviour** › **Page titles**.

The summaries of a page view add up to its reading time in whole seconds, so the totals are exact.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
