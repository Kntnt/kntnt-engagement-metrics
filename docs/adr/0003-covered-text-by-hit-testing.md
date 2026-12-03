# Covered text is found by hit testing

Text under something else on the page is not visible, so it earns no reading time. Examples are a fixed header the text slides under, a banner at the bottom, a cookie banner and a pop-up.

The core finds covered text by asking the browser which element is on top (`document.elementFromPoint`). It asks at points down the centre line of each text element in the reading zone. Where the answer is neither the text element nor something inside it, that strip counts as covered. The check runs when a scroll ends, when the window changes size, and every few seconds while the clock runs or while covered text is all that stops it. Covered strips are kept in window coordinates, because what covers text is almost always fixed to the window.

Two misses are accepted:

- layers that let the pointer through (`pointer-events: none`), such as a fade over the end of a text;
- covering that leaves the centre line free.

The maintainer asked that only text that is truly visible be counted, and accepted heuristics to keep the code small. This check catches every case he named with a few dozen cheap calls per check and a few hundred bytes of code.
