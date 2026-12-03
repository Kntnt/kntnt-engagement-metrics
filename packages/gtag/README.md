# @kntnt/engagement-metrics-gtag

Google Analytics 4 (gtag.js) add-on for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). Sends reading and scanning progress events to GA4 at configurable thresholds.

## Installation

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-gtag
```

## Usage

### ESM (bundler)

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerGtag } from '@kntnt/engagement-metrics-gtag'

const measurer = createMeasurer({ selector: 'article p' })
registerGtag(measurer, {
  readingThresholds: [10, 25, 50, 75, 90, 100],
  scanningThresholds: [25, 50, 75, 100],
})
measurer.start()
```

### IIFE (script tag)

```html
<script src="https://unpkg.com/@kntnt/engagement-metrics@1.0.1/dist/kntnt-engagement-metrics.min.js" integrity="sha384-R8QivJN4UIb6dgqLx+qOCQYekkPEzypqVLUjFT5HzCLffE3E1BW8rv0bzQyp4l//" crossorigin="anonymous"></script>
<script src="https://unpkg.com/@kntnt/engagement-metrics-gtag@1.0.1/dist/kntnt-engagement-metrics-gtag.min.js" integrity="sha384-HOS4U3Nnnn4STO4gB8qFEpRR86dAxDO/bIbCR3zwJkitoXuMT40qzp1Tij4BDfvU" crossorigin="anonymous"></script>
<script>
  KntntEngagementMetrics.measurer = KntntEngagementMetrics.start({ selector: 'article p' })
  KntntEngagementMetrics.gtag.register()
</script>
```

## Scanning events wait for the first scroll

The add-on sends no scanning event until the visitor has scrolled at least once. After the first scroll it reports every scanning threshold already reached. A page that cannot be scrolled therefore sends no scanning events; its reading events are unaffected.

Any `scroll` event counts, including the one a browser fires when it restores the scroll position on reload or jumps to a `#fragment` in the address. Those visits send scanning events at load.

The rule exists for Matomo, which counts every event as an interaction, so a scanning event sent at load would mean the visit can never be a bounce. GA4 bases its bounce rate on engaged sessions, which ordinary events do not create, but this add-on follows the same rule so that one visit gives the same events in both tools.

## Documentation

See the [main repository](https://github.com/Kntnt/kntnt-engagement-metrics) for full documentation, including how to register custom dimensions in GA4 and view engagement data in your reports.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
