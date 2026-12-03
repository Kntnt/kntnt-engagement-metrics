# @kntnt/engagement-metrics-overlay

Real-time visual overlay add-on for [`@kntnt/engagement-metrics`](https://www.npmjs.com/package/@kntnt/engagement-metrics). Colour-codes each tracked element by reading state and displays a live metrics panel — useful for debugging, demos, and experimenting with measurement parameters.

## Installation

```bash
npm install @kntnt/engagement-metrics @kntnt/engagement-metrics-overlay
```

## Usage

### ESM (bundler)

```js
import { createMeasurer } from '@kntnt/engagement-metrics'
import { registerOverlay } from '@kntnt/engagement-metrics-overlay'

const measurer = createMeasurer({ selector: 'article p' })
registerOverlay(measurer)
measurer.start()
```

### IIFE (script tag)

```html
<script src="https://unpkg.com/@kntnt/engagement-metrics@1.0.1/dist/kntnt-engagement-metrics.min.js" integrity="sha384-R8QivJN4UIb6dgqLx+qOCQYekkPEzypqVLUjFT5HzCLffE3E1BW8rv0bzQyp4l//" crossorigin="anonymous"></script>
<script src="https://unpkg.com/@kntnt/engagement-metrics-overlay@1.0.1/dist/kntnt-engagement-metrics-overlay.min.js" integrity="sha384-DfllX2ZRaoNFk9ZNRDUvPzC0KPs7UKPz1bQ46nkyIiEtCNHL3SapJ33bdPa/zsHZ" crossorigin="anonymous"></script>
<script>
  KntntEngagementMetrics.measurer = KntntEngagementMetrics.start({ selector: 'article p' })
  KntntEngagementMetrics.overlay.register()
</script>
```

Toggle the overlay with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>.

## Documentation

See the [main repository](https://github.com/Kntnt/kntnt-engagement-metrics) for full documentation.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
