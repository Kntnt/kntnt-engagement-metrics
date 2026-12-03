# Event names are machine-readable, with the value early

Every event name follows one pattern: a short word for the metric, then the value, then the unit. Times are always in seconds and shares always in percent.

| Report | Matomo action (category `Reading`) | GA4 event name |
|---|---|---|
| Reading time milestones | `read 10s`, `read 30s`, `read 60s`, `read 120s`, `read 300s` | `read_10s` … `read_300s` |
| Reading ratio milestones | `read 25%`, `read 50%`, `read 75%`, `read 90%` | `read_25pct` … `read_90pct` |
| Scroll depth milestones | `scroll 25%`, `scroll 50%`, `scroll 75%`, `scroll 100%` | `scroll_25pct` … `scroll_100pct` |
| Summary | `read time`, with the added seconds as the event value | `read_time`, with the parameter `read_seconds` |

In Matomo the event name is the page title, so the reports can be broken down by article. In GA4 every event also carries the parameters `reading_time`, `reading_ratio` and `scroll_depth`.

The maintainer wanted names that a program can parse as easily as a person can read them, with the distinguishing value early so that truncated labels still differ. One regular expression parses each tool's milestones: `^(read|scroll) (\d+)(s|%)$` for Matomo and `^(read|scroll)_(\d+)(s|pct)$` for GA4. The summary has no number in its name, so it cannot be mistaken for a milestone.

GA4 shows event names in its Events report without any setup, while parameters must be registered first. That is why milestones are separate event names and not one event with a parameter.

The names are English and fixed. A site that wants other names writes a few lines against the DOM events (ADR-0007). GA4's own `scroll` event measures the whole page, and the documentation points out the difference.
