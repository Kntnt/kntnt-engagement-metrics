# Loading code later

The core does not load code later. It is one IIFE file with every feature in it, and it never fetches a second file on demand, not even for the features that most pages never need, such as clipped text, the page's frame and text out of sight sideways.

## Why this is out of scope

The idea is to leave the rare features out of the core's file and load them once the core finds a page that needs them. It would break two things the library promises, and gain little:

- **No network requests.** `docs/architecture.md` and ADR-0006 promise that the core makes none. A second file is a request, and it comes on exactly the pages that need the code, so those pages get slower to measure, not faster.
- **One file, pinned and allowed.** A site installs the core with one script tag, often from unpkg or jsDelivr with an SRI hash (ADR-0012, ADR-0013). The page's `integrity` attribute covers only that file. A second file would have to be allowed by the site's CSP, from whatever host it uses, and the core would have to carry the second file's hash to check it.
- **Little to gain.** In December 2026 the rare features came to an estimated 1 to 1.5 KB of the core's 6.9 KB gzipped. Without them the core was still far from the 3 KB goal that ADR-0015 then had.

The core is made smaller by making its code smaller (#44), not by splitting it.

## Prior requests

- #41: "Make the core faster, then smaller", which listed it as a direction to weigh
