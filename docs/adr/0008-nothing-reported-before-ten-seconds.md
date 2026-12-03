# Nothing is reported before 10 seconds of reading time

No report is sent until reading time reaches the reporting threshold, which is 10 seconds by default.

In Matomo, every event is an action, and a visit with more than one action is not a bounce. Matomo has no way to mark an event as non-interactive (matomo-org/matomo#9199). 1.x therefore turned almost every visit into a non-bounce. With the threshold, a bounce in Matomo again means the visitor did not read.

The 10 seconds match GA4's rule that a session lasting 10 seconds is engaged. GA4's bounce rate is not affected by custom events. Even so, the same threshold for every add-on gives the same data in both tools.

## Considered options

- **Sending the summary as a Matomo ping,** which is not an action, and storing the values in visit-scoped custom dimensions. Rejected, because a visit-scoped value holds only the last page of a visit.
