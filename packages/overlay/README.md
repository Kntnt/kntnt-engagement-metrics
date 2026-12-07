# @kntnt/engagement-metrics-overlay

A developer tool for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). It shows the measurement on the page as it happens. What the core measures, and all its settings, are in the [main README](https://github.com/Kntnt/kntnt-engagement-metrics#readme).

**Never load the overlay in production.** It is for a developer's own browser, a staging site or a demo, such as the [live demo](https://kntnt.github.io/kntnt-engagement-metrics/).

## Installation

### Script tags

Load the core's file and the overlay's file, in any order:

```html
<script src="/js/kntnt-engagement-metrics.min.js" defer></script>
<script src="/js/kntnt-engagement-metrics-overlay.min.js" defer></script>
```

The overlay's tag takes two attributes:

| Attribute | Default | Meaning |
|---|---|---|
| `data-mode` | `inspect` | `inspect` or `check`. See below. |
| `data-hotkey` | `KeyD` | The key that hides and shows the overlay together with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>, as a [`KeyboardEvent.code`](https://developer.mozilla.org/docs/Web/API/KeyboardEvent/code). |

### ESM

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-overlay
```

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerOverlay } from '@kntnt/engagement-metrics-overlay'

const measurer = createMeasurer()
const overlay = registerOverlay(measurer, { mode: 'inspect', hotkey: 'KeyD' })
measurer.start()
```

`registerOverlay()` returns an object whose `destroy()` removes the overlay from the page.

## Inspect mode

Inspect mode is the default. It draws over the page:

- the reading zone, as a blue band across the window;
- covered text, as red hatching;
- each piece of text with an orange outline, and the parts of it that have been credited in green.

A panel in the top right corner shows the reading time, the reading ratio, the scroll depth, whether the clock is running and why it is stopped, and the five latest reports. Its sliders change the reading speed, the top and bottom of the reading zone, and the scroll speed at which scrolling counts as fast, while the page is measured.

The overlay updates four times a second while it is shown, and costs nothing while it is hidden. It never changes the page's own elements, and its drawing lets the pointer through, so the core's check for covered text sees the text under it. The panel does cover what lies under it: on a narrow window it may cover text, which then earns no reading time.

## Check mode

Check mode shows only a small start and stop button. It is for timing your own reading against the measurement, as in the rough check described in the main README.

```html
<script src="/js/kntnt-engagement-metrics-overlay.min.js" data-mode="check" defer></script>
```

1. Press **Start** when you begin to read. The overlay notes the time and the metrics.
2. Read as you normally would.
3. Press **Stop** when you are done. The overlay shows the time that passed, and how much the reading time, reading ratio and scroll depth changed between start and stop. The reading ratio and scroll depth fall when hidden text opens, so their change can be negative.

It also offers the result as JSON to copy, with the page's address without its query and fragment, its title and the settings. Of a page opened from a file it gives only the file's name, and of a `data:` or `blob:` page only the scheme. Nothing is sent anywhere.

The address keeps its path, because the path names the page. On a private page, such as a preview whose path names a reader or a draft, the address and the title can tell more than you mean to share. Share the JSON only for a public page.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
