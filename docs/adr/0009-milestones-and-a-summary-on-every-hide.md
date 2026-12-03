# Milestones, and a summary each time the page is hidden

Add-ons send two kinds of report:

- **Milestones,** each once per page view, when it is reached. The defaults are:
  - reading time: 10, 30, 60, 120 and 300 s;
  - reading ratio: 25, 50, 75 and 90 %;
  - scroll depth: 25, 50, 75 and 100 %.
- **A summary** each time the page is hidden. It carries the reading time added since the previous summary.

Milestones show distributions, such as how many page views were read for at least 30 seconds. They are sent while the page is open, so they arrive even if a summary is lost. The summary makes the total reading time exact, even when the visitor leaves and comes back, which is common on phones.

Reading ratio stops at 90 %, because a reader who is faster than the reading speed rarely gives the last lines their full time. Scroll depth is measured exactly and can reach 100 %. Reading ratio uses quarters rather than tenths because it is an estimate, uncertain by about ±20 %. Tenths would mostly show noise, and they would double the number of events, each of which is an action in Matomo. Scroll depth also uses quarters by default. A site that wants to see more precisely where its readers stop can switch to tenths.

## Considered options

- **One summary, sent the first time the page is hidden.** Matomo's own average event value would then equal the average reading time. Rejected, because everything read after the visitor comes back would be lost.

## Consequences

- Matomo's average event value for the summary is an average per summary, not per page view. The average reading time is the total divided by the number of page views. In GA4 it is a calculated metric.
- A page that is read to the end sends at most 13 milestones plus its summaries, about as many events as 1.x sent.
