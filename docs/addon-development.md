# Add-on development guide

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`.

## What an add-on is

An add-on receives the core's reports and passes them on, usually to an analytics tool. The core decides *what* is reported and *when* (ADR-0007): the reporting threshold, the milestones and the summaries. The add-on only decides *how*. It never measures anything itself and never keeps thresholds of its own.

There are two kinds of report (`docs/api-contracts.md`):

- `MilestoneReport`: `{ type: 'milestone', metric, value, metrics }`, emitted once per milestone per page view;
- `SummaryReport`: `{ type: 'summary', addedReadingTime, metrics }`, emitted each time the page is hidden. It carries the whole seconds added since the previous summary.

When `stop()` or `reset()` ends a page view, the core then dispatches `kntnt-engagement-metrics:end` on `document`, with no detail. It is not a report, and no `subscribe()` receiver gets it.

## The smallest add-on: a few lines on a page

Any script can listen for the core's DOM events, without importing anything. This example sends reports to Plausible:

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

On a site with a strict CSP, put the same code in a file of its own.

## Rules for every add-on

1. **Use the names from ADR-0010** unless the tool forbids them. That means a short metric word, then the value, then the unit, with seconds for time and percent for shares. Programs that read the reports then work across tools.
2. **Never throw.** Wrap every call to the analytics tool in `try`/`catch`, and warn at most once per problem.
3. **Use the tool already on the page.** Wait until it is ready if it has settings to apply, and never load it yourself (ADR-0011).
4. **Never touch consent.** That belongs to the analytics tool.
5. **Send nothing the core did not report.** In particular, send nothing before the reporting threshold. The core already guarantees this, so do not add delays or thresholds of your own.
6. **Keep the totals exact.** Send `addedReadingTime` as it is. Summing the summaries gives the page view's total reading time in whole seconds.
7. **Hold reports no longer than their page view.** An add-on that holds reports until its tool is ready sends or drops them when the page view ends: on a `pagehide` that is not `persisted`, and on `kntnt-engagement-metrics:end`, which both entry points listen for. In a single-page app, `reset()` ends each view without leaving the page, and an earlier view's reports, with its title, must not reach a tool that becomes ready on a later one. With several measurers on one page, the ESM entry hears every measurer's end, so drop what waits only while the tool is not ready.

## A packaged add-on in this repository

```
packages/<name>/
├── src/
│   ├── index.ts      → export function register<Name>(measurer, options?): () => void
│   ├── send.ts       → (report) => calls to the tool: the whole logic, pure where possible
│   ├── tool.ts       → finds the tool on the page and checks it is ready (DOM)
│   ├── iife.ts       → reads data- attributes from document.currentScript, listens for the DOM events
│   └── *.test.ts
├── package.json      → name @kntnt/engagement-metrics-<name>, peerDependencies core ^2
└── tsconfig.json
```

- **The npm package** is `@kntnt/engagement-metrics-<name>`. **The IIFE file** is `kntnt-engagement-metrics-<name>.min.js`.
- **The ESM entry** subscribes with `measurer.subscribe(handler)` and returns the unsubscribe function.
- **The IIFE entry** adds listeners for `kntnt-engagement-metrics:milestone` and `kntnt-engagement-metrics:summary` on `document`, and, if it holds reports, for `kntnt-engagement-metrics:end`. It needs nothing from the core's namespace, so script order does not matter. It guards against loading twice with `Symbol.for('kntnt-engagement-metrics-<name>')` on `window`.
- **Options** come from `data-` attributes on the add-on's own script tag, read once while the script executes (`document.currentScript` is `null` later).
- **The peer dependency** on the core starts at the first core version with all that the add-on relies on: `^2.1.0` for an add-on that listens for `kntnt-engagement-metrics:end`, as the Matomo add-on does. A peer dependency does not reach the script-tag files, so such an add-on's README says that its file and the core's are updated together.

## Testing an add-on

- **Unit-test `send.ts`** with hand-made reports. Assert the exact calls: names, values, parameters and order.
- **Unit-test `tool.ts`** against stubs of each way the tool can be installed, plus "absent" and "throws".
- **Add a Playwright scenario** that loads the core's and the add-on's IIFE files on a real page with the tool stubbed. Fast-forward the clock past the reporting threshold with `page.clock`, and assert what reached the stub. `docs/testing-strategy.md` lists the stubs for Matomo and GA4.
