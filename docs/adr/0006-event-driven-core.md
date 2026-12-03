# The core is event-driven

The core runs no loop. Between events, reading time grows linearly. Events are:

- scroll, and the end of a scroll;
- a change in visibility or focus;
- the visitor using the page;
- a change in size;
- the moment the zone's uncredited text runs out;
- a milestone.

The core therefore computes when the next event will happen and keeps at most one timer for it. It never runs once per frame, and it credits the real time that has passed.

Element positions are cached in document coordinates and measured again in one batch when sizes change. The reading zone, the credited text and the scroll depth are computed from the cached positions and `scrollY`, not from `IntersectionObserver` thresholds. The core makes no network requests and stores nothing.

The reason is cost. 1.0.0 woke the main thread on every frame and used about 350 ms of CPU per 30 s on a page where nobody did anything. A 200 ms timer loop used about 30 ms. The budgets 2.0.0 must meet are in ADR-0015.
