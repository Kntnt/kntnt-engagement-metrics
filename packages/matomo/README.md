# @kntnt/engagement-metrics-matomo

Matomo Analytics add-on for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). Sends reading and scanning progress events to Matomo at configurable thresholds.

## Installation

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-matomo
```

## Usage

### ESM (bundler)

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerMatomo } from '@kntnt/engagement-metrics-matomo'

const measurer = createMeasurer({ selector: 'article p' })
registerMatomo(measurer, {
  readingThresholds: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  scanningThresholds: [25, 50, 75, 100],
})
measurer.start()
```

### IIFE (script tag)

```html
<script src="https://unpkg.com/@kntnt/engagement-metrics@1.0.1/dist/kntnt-engagement-metrics.min.js" integrity="sha384-R8QivJN4UIb6dgqLx+qOCQYekkPEzypqVLUjFT5HzCLffE3E1BW8rv0bzQyp4l//" crossorigin="anonymous"></script>
<script src="https://unpkg.com/@kntnt/engagement-metrics-matomo@1.0.1/dist/kntnt-engagement-metrics-matomo.min.js" integrity="sha384-pOqEkq3lLB5Vsoeke1efoAUbnn50PCesQAAa2rWHMFck3ncdofqUZoKA8xKvYy+6" crossorigin="anonymous"></script>
<script>
  KntntEngagementMetrics.measurer = KntntEngagementMetrics.start({ selector: 'article p' })
  KntntEngagementMetrics.matomo.register()
</script>
```

## Scanning events wait for the first scroll

The add-on sends no scanning event until the visitor has scrolled at least once. After the first scroll it reports every scanning threshold already reached. A page that cannot be scrolled therefore sends no scanning events; its reading events are unaffected.

Any `scroll` event counts, including the one a browser fires when it restores the scroll position on reload or jumps to a `#fragment` in the address. Those visits send scanning events at load.

The reason is the bounce rate. Matomo counts every event as an interaction, so a visit with any event is never a bounce. Without this rule, a short article that fits on the first screen would send scanning events as soon as the page loads, and no visit to it could count as a bounce. The GA4 add-on follows the same rule, so one visit gives the same events in both tools.

## Documentation

See the [main repository](https://github.com/Kntnt/kntnt-engagement-metrics) for full documentation, including how to set up Matomo custom dimensions and view engagement data in your Matomo dashboard.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
