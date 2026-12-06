# Architecture

> **Status:** this document specifies 2.0.0. Terms are defined in `GLOSSARY.md`, and the decisions and their reasons are in `docs/adr/`.

## Overview

Kntnt Engagement Metrics is a monorepo with four browser packages. The **core** measures reading and emits **reports**. **Add-ons** pass the reports on to Matomo and GA4. The **overlay** shows the measurement to a developer. 2.0.0 is written from scratch (ADR-0001). The model comes from the hand-written 2018 version in `legacy/2018/`, and the tooling from 1.x.

## Design principles

1. **Small and cheap.** The core is at most 6.5 KB gzipped, with 3 KB as the goal. On a page where nobody does anything, it uses almost no CPU: it runs no loop and keeps at most one timer (ADR-0006). The budgets are alarms, not targets to optimise towards (ADR-0015).
2. **No runtime dependencies** and no polyfills. It supports browsers from about the last two years, and does nothing at all in older ones (ADR-0005).
3. **Harmless to the host page.**
   - It defines no globals beyond `window.KntntEngagementMetrics`, which is branded.
   - It never throws into the page, writes no page styles, makes no network requests and stores nothing.
   - Every listener goes through one `AbortController`.
4. **Installed without code.** The IIFE files are configured with `data-` attributes and start by themselves (ADR-0012).
5. **The core decides what is reported; add-ons decide how** (ADR-0007).
6. **Comments explain why.** Like the 2018 code, the source records the reason behind every rule that is not obvious.

## Packages

```
packages/
├── core/      → @kntnt/engagement-metrics            (no dependencies)
├── matomo/    → @kntnt/engagement-metrics-matomo     (peer: core ^2)
├── gtag/      → @kntnt/engagement-metrics-gtag       (peer: core ^2)
└── overlay/   → @kntnt/engagement-metrics-overlay    (peer: core ^2)
```

Each package builds three outputs:

- an ESM entry with `.d.ts` declarations (`bun build` plus `tsc --emitDeclarationOnly`);
- a minified IIFE file, `kntnt-engagement-metrics[-<name>].min.js`;
- the same IIFE file attached to the GitHub release (ADR-0013).

## Core modules

This is a suggested split. What matters is that each module can be unit-tested without a DOM.

```
packages/core/src/
├── index.ts          → public exports (createMeasurer, types)
├── iife.ts           → reads data- attributes, creates and starts the measurer, sets up the branded namespace
├── config.ts         → defaults, parsing data- attributes, validation          (pure)
├── letters.ts        → whitespace normalisation and letter counting            (pure)
├── text.ts           → finds the text root, the text and its parts, drops nested matches (DOM)
├── geometry.ts       → the batched cache of positions, rendered letters and maxScroll (DOM)
├── clip.ts           → what the elements around a box clip, and the part of a span a clip leaves (DOM)
├── sight.ts          → whether text is in sight, and whether an observer's report changes that (pure)
├── sight-pause.ts    → the transform transitions that pause the sight observer, and when it observes again (pure)
├── zone.ts           → the zone and each element's zone and available intervals (pure)
├── coverage.ts       → the covered-text check with elementFromPoint             (DOM)
├── presence.ts       → visibility, focus and the activity listeners             (DOM)
├── scroll.ts         → the averaged scroll speed, fastScrollUntil, end of scroll (pure core, DOM wrapper)
├── clock.ts          → settle(): crediting letters top down; next-event time   (pure)
├── reporting.ts      → threshold, milestones, summary accounting, emitting     (pure core, DOM wrapper)
├── interval-set.ts   → disjoint [start, end] shares, from 1.x                   (pure)
├── measurer.ts       → wires the modules together, owns the single timer and the AbortController
└── types.ts          → public types
```

Data flow for each event:

```
browser event ─► measurer handler ─► clock.settle(now)
                                        ├─ credits letters, adds reading time
                                        ├─ updates scroll depth, zone, running state
                                        ├─ reporting: threshold, milestones ─► receivers, then DOM events
                                        └─ schedule(): sets the single timer to the next event
```

## Add-ons

An add-on is a function from a report to zero or more analytics calls. Its entry points share that function:

- **The ESM `register…(measurer)`** subscribes it with `measurer.subscribe()`.
- **The IIFE** listens for the core's DOM events on `document`. Script order therefore does not matter, and the add-on needs nothing from the core's namespace. A symbol on `window` guards against loading it twice.

The Matomo and GA4 add-ons find the analytics tool already on the page, wait for it where needed, and never touch consent (ADR-0011). Their event names follow ADR-0010. `docs/addon-development.md` covers how to write another add-on.

## Overlay

The overlay is a developer tool and never runs in production:

- **Inspect mode** draws the zone, covered strips and credited text in its own layer, from `measurer.inspect()`, and shows a HUD with live values and sliders. It updates every 250 ms while open, and its cost is outside the core's budget.
- **Check mode** shows only a start and stop button, for the rough check (ADR-0014).

It renders in a closed Shadow DOM, without `innerHTML`.

## Tooling

| Tool | Purpose |
|---|---|
| Bun, pinned to one version | Package manager, bundler, test runner |
| TypeScript, strict, ES2022 | Types and declarations |
| Biome | Lint and format |
| lefthook | Git hooks |
| Playwright | End-to-end tests in Chromium with real layout, and the CPU budget over CDP |
| GitHub Actions | CI, and publishing with npm trusted publishing and provenance (ADR-0013) |

`docs/ci-and-hooks.md` describes the workflows, and `docs/testing-strategy.md` the tests and budgets.
