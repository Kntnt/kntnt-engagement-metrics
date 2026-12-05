# Covered text is found by hit testing

Text under something else on the page is not visible, so it earns no reading time. Examples are a fixed header the text slides under, a banner at the bottom, a cookie banner and a pop-up.

The core finds covered text by asking the browser which element is on top (`document.elementFromPoint`). It asks at points down the centre line of each text element in the reading zone. Where the answer is neither the text element nor something inside it, that strip counts as covered. The check runs when a scroll ends, when the window changes size, and every few seconds while the clock runs or while covered text is all that stops it. Covered strips are kept in window coordinates, because what covers text is almost always fixed to the window.

Two misses are accepted:

- layers that let the pointer through (`pointer-events: none`), such as a fade over the end of a text;
- covering that leaves the centre line free.

The maintainer asked that only text that is truly visible be counted, and accepted heuristics to keep the code small. This check catches every case he named with a few dozen cheap calls per check and a few hundred bytes of code.

**2026-12-05:** a hit on an element around the text counts as visible too (#39). `elementFromPoint` skips an element with `pointer-events: none` and returns what lies under it, which for text with `pointer-events: none`, on itself or on an element around it, is an element around the text. The strip was marked covered, so such text was never credited, and once the rest of the zone was credited, covered text was all that stopped the clock and the check ran every `coverageInterval` on an idle page. A paragraph with `pointer-events: none` held a short page's reading ratio at 0.511 and made 240 hit tests a minute without end, and with `pointer-events: none` on the article nothing was credited at all. Where the answer is an element around the text, nothing that can be hit lies over the text at that point. A fixed header, a banner or a pop-up is not around the text, so it is still found. Text under `visibility: hidden` cannot be hit either, and was marked covered in the same way. It is now credited, as text under `opacity: 0` already was: ADR-0016 counts both as rendered, and the maintainer accepted that both are credited. Skipping the check for text with `pointer-events: none` was rejected, because such text would then be credited under a fixed header or a cookie banner. `elementsFromPoint` skips such elements too, so it does not help. Text with `pointer-events: none` over a layer that can be hit and is not around it, such as a background fixed behind the page, is still marked covered. This is accepted.
