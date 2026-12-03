# @kntnt/engagement-metrics

The core of Kntnt Engagement Metrics. It estimates how long a visitor actually read a page's text, and how much of it, and emits what it finds as reports. Add-ons pass the reports on to Matomo, Google Analytics 4 or another tool. It has no dependencies.

What it measures, how to install it, its settings, its reports and its API are all in the [main README](https://github.com/Kntnt/kntnt-engagement-metrics#readme).

## Installation

```bash
npm install @kntnt/engagement-metrics
```

The package also holds the script-tag file, `dist/kntnt-engagement-metrics.min.js`, which is configured with `data-` attributes and starts by itself.

## Add-ons

- [`@kntnt/engagement-metrics-matomo`](https://www.npmjs.com/package/@kntnt/engagement-metrics-matomo) sends the reports to Matomo.
- [`@kntnt/engagement-metrics-gtag`](https://www.npmjs.com/package/@kntnt/engagement-metrics-gtag) sends the reports to Google Analytics 4.
- [`@kntnt/engagement-metrics-overlay`](https://www.npmjs.com/package/@kntnt/engagement-metrics-overlay) is a developer tool that shows the measurement on the page.

## License

[MIT](https://github.com/Kntnt/kntnt-engagement-metrics/blob/main/LICENSE) — Copyright (c) 2026 Kntnt Sweden AB
