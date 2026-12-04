# Reading time is capped by the reading zone

The library estimates how long a visitor spent reading. It does not try to say which paragraphs were read, because nobody knows where on the screen the visitor is looking.

Only text in the **reading zone** can earn reading time. The zone is the middle two thirds of the visible part of the window, minus covered text (ADR-0003). It reaches the window's top edge when the page cannot scroll further up, and its bottom edge when the page cannot scroll further down. Otherwise a title at the very top or the last lines at the very bottom could never be read.

Every letter earns reading time once, at the reading speed (ADR-0004). Within the zone, the time goes to text that is not yet credited, from the top down, skipping text that already is. When all text in the zone is credited, the clock stops. It starts again when uncredited text enters the zone.

The clock also stops in three cases:

- the page is hidden;
- the window has lost focus and the visitor has not used the page since;
- the visitor is scrolling fast.

Fast means at least 400 px/s, averaged over at least 200 ms. The clock starts again 500 ms after the last fast scroll. Slow scrolling does not stop the clock, because many people read while they scroll slowly. The averaging and the release come from the 2018 code, and the speed from the rough check (ADR-0014). They are starting values, not proven ones.

## Considered options

- **The 1.x model:** a countdown per paragraph, from the top, over the whole window. An abandoned tab gets a whole screen counted as read. A partial scroll leaves lines on the screen that the model can count again, because progress is kept per paragraph rather than per line.
- **Weighting by position in the viewport,** after Grusky et al. (CHI 2017). The weights must be calibrated against eye tracking, and without knowing where the eyes are, the total time is no better.
- **A separate idle timeout of 30 s.** The cap replaces it. An abandoned tab can now earn at most the reading time of one zone, roughly 20–50 s depending on the screen. An idle timeout only helps if it is shorter than that, and then it also stops real readers.

## Consequences

Readers who are slower than the reading speed are under-counted, so the cap is conservative. The zone's size, the reading speed and the scroll thresholds are settings that the rough check (ADR-0014) may adjust.

**2026-12-04:** the scroll speed was raised from 50 px/s, the 2018 value, to 400 px/s after the rough check (#31). On a phone the reader flicked a third to half a screen at a time while reading, at several hundred px/s, and 50 px/s stopped the clock on every flick. Replaying his scroll log, that accounted for 31 of the 32 seconds the measurement missed. At 400 px/s the same log leaves the clock running 98 % of the time instead of 92 %, and skimming, at 1000 px/s and more, still stops it.
