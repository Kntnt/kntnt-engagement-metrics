# A smaller IIFE build

The core ships one IIFE file. There is no smaller variant that leaves out features, such as clipped text, the page's frame and text out of sight sideways, for sites that think they do not need them.

## Why this is out of scope

A smaller build trades accuracy for bytes, on the pages where the accuracy matters:

- **It counts text nobody can see.** Without the clips, a "Read more" preview, a closed accordion folded with `max-height` or a teaser cut with `-webkit-line-clamp` counts all its letters. Without the frame, an app shell's text counts only as far as the window reaches. Without sideways sight, every slide of a carousel counts. The reading ratio and scroll depth then mean something else on those pages, which ADR-0002 and ADR-0016 exist to prevent.
- **The site owner cannot tell.** Whether a site's pages hold such text depends on its theme, its plugins and what editors put in the text. Few owners know, and a page added next year may hold it.
- **It doubles the work.** Two files to build, test end to end, budget and attach to each release, with SRI hashes for both.
- **Little to gain.** In December 2026 those features came to an estimated 1 to 1.5 KB of the core's 6.9 KB gzipped. Without them the core was still far from the 3 KB goal that ADR-0015 then had.

The core is made smaller by making its code smaller (#44), so that every site gets the same measurement.

## Prior requests

- #41: "Make the core faster, then smaller", which listed it as a direction to weigh
