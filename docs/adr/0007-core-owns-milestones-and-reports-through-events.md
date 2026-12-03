# The core owns the milestones and reports through events

The core, not each add-on, holds the list of milestones and the reporting threshold (ADR-0008), so all add-ons on a page report the same data. It emits two kinds of report, **milestone** and **summary** (ADR-0009). Each carries the current reading time, reading ratio and scroll depth.

The reports reach their receivers in two ways:

- to add-ons registered through a small JavaScript API;
- as DOM `CustomEvent`s on `document`.

With the DOM events, any script can listen without the API, and a custom add-on, for example for Fathom or Plausible, takes a few lines. Current values can also be read at any time. An error in one add-on affects neither the other add-ons nor the measurement.

This replaces 1.x, where every add-on was notified on every tick and kept its own thresholds.
