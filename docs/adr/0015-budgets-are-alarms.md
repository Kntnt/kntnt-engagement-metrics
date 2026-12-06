# The size and CPU budgets are alarms

CI requires two things:

- the core is at most 6.5 KB gzipped, with 3 KB as the goal;
- on a long article where nobody does anything, the library uses at most 10 ms of main-thread CPU in the first 30 s after load, measured in Chromium over the DevTools protocol.

The limits were set before anyone knew what 2.0.0 would cost. If 2.0.0 misses them, the agent stops and raises it with the maintainer instead of optimising on its own. Aggressive optimisation risks breaking or degrading the measurement. The limits are tightened once real figures exist.

**2026-12-03:** the size limit was raised from 4 KB to 5 KB. The reports (#24) took the core to about 4.2 KB before covered text and rescanning were added, and the maintainer chose a higher limit over optimising. The CPU budget was unchanged.

**2026-12-04:** the size limit was raised from 5 KB to 6 KB. Counting only the rendered parts of text (#34) and measuring the reading ratio against them (#35) took the core from 4975 to 5374 bytes, and the maintainer chose a higher limit over optimising. The CPU budget was unchanged.

**2026-12-05:** the size limit was raised from 6 KB to 6.5 KB. Cutting the reading zone to the page's frame (#37) and leaving out text that is out of sight sideways until more than half of it shows (#38) took a prototype of the core from 5897 to 6160 bytes, and the maintainer chose a higher limit over optimising. The CPU budget was unchanged.

**2026-12-05:** until the core has been made faster and smaller (#41), the budgets are goals, not requirements. A change that exceeds one is finished and landed, and its figures are reported on #41. In CI a failing budget only warns, so it stops neither `main` nor a release. The maintainer would rather have the functionality in place first, and then optimise in one piece of work, CPU time first and download size second, than stop each change at a limit. The limits stay where they are. When #41 is done, they become requirements again, tightened to the new figures.

**2026-12-06:** #41 now covers CPU time only, and making the core smaller has moved to #44, which starts once #41 is done. When #41 is done, the CPU budget becomes a requirement again, while the size budget stays a goal until #44 is done. The core stays one file with every feature: neither a second file loaded on demand nor a smaller variant without the features most pages never need (`.out-of-scope/`). The maintainer wants the core fast first, and will judge how far to simplify its code once that work is done, rather than aim at a size picked in advance.
