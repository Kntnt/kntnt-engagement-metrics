# The size and CPU budgets are alarms

CI requires two things:

- the core is at most 4 KB gzipped, with 3 KB as the goal;
- on a long article where nobody does anything, the library uses at most 10 ms of main-thread CPU in the first 30 s after load, measured in Chromium over the DevTools protocol.

The limits were set before anyone knew what 2.0.0 would cost. If 2.0.0 misses them, the agent stops and raises it with the maintainer instead of optimising on its own. Aggressive optimisation risks breaking or degrading the measurement. The limits are tightened once real figures exist.
