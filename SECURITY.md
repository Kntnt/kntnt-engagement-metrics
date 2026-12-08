# Security policy

Kntnt Engagement Metrics runs on other people's sites, so a vulnerability in it can reach every page that loads it. Please report one privately, as below, and not in a public issue, pull request or discussion.

## Reporting a vulnerability

Report it through GitHub's private vulnerability reporting: on the repository's **Security** tab, choose **Report a vulnerability**, or go straight to [the form](https://github.com/Kntnt/kntnt-engagement-metrics/security/advisories/new). Only you and the maintainer can see the report.

Please include:

- what is affected: a package and its version, its npm entry or its script-tag file, a workflow, or a page on the demo site;
- how to reproduce it, as a page, a script or the steps;
- what an attacker gains, and what they must already control to gain it;
- whether anyone else knows of it, or it is already public.

What happens next:

1. The maintainer answers in the report, and tells you whether it is confirmed as a vulnerability.
2. A confirmed vulnerability is fixed in private, in the advisory's temporary fork.
3. The fix is released, and the advisory is published with the versions it affects and the version that fixes it. You are credited unless you ask not to be. Where it applies, GitHub assigns a CVE.

The library is open source and used at your own risk, with no promise of support (ADR-0013), so there are no fixed response times.

Please keep the vulnerability to yourself for 90 days after you report it, or until a fix is released if that comes first, so that sites can update before others learn of it. If it is already being exploited, say so in the report.

[`docs/security.md`](docs/security.md) is the library's threat model: what it protects, against whom, and how severe a finding is. It also helps you judge whether something is a vulnerability before you report it.

## What this covers

- the four packages, `@kntnt/engagement-metrics`, `@kntnt/engagement-metrics-matomo`, `@kntnt/engagement-metrics-gtag` and `@kntnt/engagement-metrics-overlay`, both as npm packages and as the script-tag files attached to each GitHub release;
- the build, CI and release workflows in `.github/workflows/`;
- the demo and the rough check's pages on GitHub Pages.

Report a vulnerability in the WordPress plugin in [its own repository](https://github.com/Kntnt/kntnt-engagement-metrics-wp), and one in Matomo or Google Analytics to their makers.

## Supported versions

| Version | Security fixes |
|---|---|
| The latest 2.x release | Yes |
| Older 2.x releases | No: update to the latest |
| 1.x | No |

A fix is released as a new 2.x version, usually a patch release, and older 2.x releases are not patched. Within 2.x every release keeps the API, so updating is the fix. 1.x is no longer maintained (ADR-0013, `CHANGELOG.md`).

A site that pins an exact version and its SRI hash, as the README recommends, gets a fix only when it updates the version and the hash. The advisory names both.
