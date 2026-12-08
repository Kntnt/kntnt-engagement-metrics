# Contributing to Kntnt Engagement Metrics

Thanks for considering a contribution. Everything from a typo fix to a new add-on is welcome. This guide covers the setup, the quality bar and how to open a pull request.

## Ways to contribute

- **Report a bug, ask a question or request a feature.** [Open an issue](https://github.com/Kntnt/kntnt-engagement-metrics/issues), and search the existing issues first to avoid duplicates. A problem with the WordPress plugin belongs in [its issues](https://github.com/Kntnt/kntnt-engagement-metrics-wp/issues).
- **Submit a pull request.** Fix a bug, improve the documentation, add a reading speed for a script the README's table lacks, with its source, or write an add-on for another analytics tool.

For anything larger than a small fix, open an issue first, so that we can agree on the approach before you put in the work.

## Development setup

```bash
git clone https://github.com/Kntnt/kntnt-engagement-metrics.git
cd kntnt-engagement-metrics
bun install                                          # also installs the Git hooks (lefthook)
bunx --bun --no-install playwright install chromium  # the browser for the end-to-end tests
```

Run `bun install` in each new checkout or worktree before you commit: the Git hooks run the lefthook in the checkout's own `node_modules`, and stop the commit without it. Use the version of [Bun](https://bun.sh/) in `.bun-version`, the one CI uses. Install Playwright's browser with `--bun`: under Node, the unpacking can hang without an error.

Install [gitleaks](https://github.com/gitleaks/gitleaks) too. The Git hook runs it before each commit, to stop a commit that holds a token, a key or another secret:

- **with Homebrew,** on macOS or Linux: `brew install gitleaks`;
- **otherwise,** download the archive for your system from [gitleaks' releases](https://github.com/gitleaks/gitleaks/releases), check it against the release's file of checksums, and put the `gitleaks` binary on your `PATH`.

Without gitleaks, the hook warns and lets the commit through.

## Quality gates

Every change must pass the gates CI runs. Run them before you open a pull request:

```bash
bun run lint         # Biome
bun run typecheck    # TypeScript
bun test             # Unit and component tests
bun run build        # All four packages
bun run test:e2e     # End-to-end tests in Chromium (Playwright)
bun run budget       # The size and CPU budgets
```

The Git hooks run the fast ones for you: lint and the type check before each commit, the tests and the build before each push. CI runs them all, in the job `check`, the job `e2e` and the budget jobs, on every push to `main` and every pull request, and on any branch when started by hand. [`docs/ci-and-hooks.md`](docs/ci-and-hooks.md) describes the hooks and the workflows.

**Secrets and security problems are looked for too.** Before each commit, the hook runs gitleaks on your staged changes and stops the commit if it finds a secret, without printing it. A hook can be skipped, and does nothing without gitleaks. GitHub's push protection checks every push whether or not the hook ran, but whoever pushes can bypass it by giving a reason, which leaves an alert, so do not rely on it alone. In CI, the jobs `codeql`, `zizmor` and `osv-scanner` look for security problems in the code, the workflows and the dependencies. A high or critical finding fails its job, and they list such findings on the run. Lower ones only warn.

**The budgets are alarms, not targets** ([ADR-0015](docs/adr/0015-budgets-are-alarms.md)).

- **The CPU budget is a requirement.** In each of six scenarios, from loading the page to an idle app shell, the library may use only so much more CPU than a page without it, and do only so much work: so many geometry measurements, hit tests and other counted calls. CI fails a change that goes over any of them. On your own machine the time limits, and the counts that timers and frames decide, are twice as loose, because its timers and processor differ from CI's, so a local pass is a first check and CI's run decides.
- **The size budget is a requirement too.** The core may be at most 8 KB compressed, and CI fails a change that makes it larger.

If your change breaks a budget, say so in the pull request, with the figures. Do not raise a limit, and do not optimise aggressively to get under it: that risks breaking or degrading the measurement.

## Testing

Tests are written first, and each goes at the lowest level that covers the behaviour.

| Level | Tool | Where | What it covers |
|---|---|---|---|
| Unit | `bun test` | `packages/*/src/*.test.ts` | The pure modules: settings, letter counting, the reading zone, the clock, scrolling, reporting, and the add-ons' mapping of reports to events. |
| Component | `bun test` with jsdom | `packages/*/src/*.test.ts` | Wiring that needs a DOM but no layout: the script tags, the namespace, receivers and DOM events, finding the text. |
| End-to-end | Playwright in Chromium | `tests/e2e/` | All four script-tag files on real pages with real layout: readers, skimmers, covered text, hidden tabs, single-page apps, and Matomo and GA4 stubs. |
| Budgets | a script, and Playwright over CDP | `tests/budget/` | The core's size, and its CPU use in six scenarios, from loading the page to an idle app shell, with counts of the work behind it. |

jsdom has no layout, so **anything that depends on positions is tested in Playwright**, not in jsdom. [`docs/testing-strategy.md`](docs/testing-strategy.md) lists the scenarios and the fixtures.

## Coding and writing standards

- **The specification comes first.** [`docs/`](docs) specifies the library, and the decisions behind it are in [`docs/adr/`](docs/adr). Read the parts that touch your change before you write code. If your change conflicts with them, raise it in the issue or the pull request rather than departing from them silently. A decision changes through its ADR, not through the code.
- **Code** follows [`docs/coding-conventions.md`](docs/coding-conventions.md). Among its rules: no runtime dependencies in the core, named exports only, `#` private fields, passive listeners, no loop and at most one timer, and layout read only where the [algorithm](docs/algorithm.md) says.
- **Add-ons** follow the rules in [`docs/addon-development.md`](docs/addon-development.md): they pass on what the core reports, never measure anything or keep thresholds of their own, never throw and never touch consent.
- **Terms** are those in [`GLOSSARY.md`](GLOSSARY.md), in code, comments and documentation alike.
- **Comments** explain why, not what.
- **Commits** have a subject in the imperative mood of at most 72 characters.
- **Documentation** is written in British English.

## Before opening a pull request

- **Make every gate green,** the end-to-end tests and the budgets included.
- **Ship new behaviour with tests,** written first. Watch a new test fail for the right reason before you make it pass: a test you have never seen fail proves nothing.
- **Keep the specification in step.** A change of behaviour changes `docs/` too, and a change to a public setting, report or API changes the README.
- **Record user-facing changes** under `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md).
- **Say plainly what you did.** In the pull request, state which gates you ran and their result, and which you could not run and why.

## Pull-request process

1. Branch from `main`, with a prefix for the kind of change: `feat/`, `fix/`, `docs/` or `refactor/`. Keep each pull request to a single concern.
2. Make sure the quality gates pass locally.
3. Open the pull request against `main`. CI runs `check`, `e2e` and the budget jobs, and all of them must be green. It also runs the security jobs, which fail on a high or critical finding and warn on lower ones: say in the pull request if they list a finding in your change.
4. Describe what changed and why, and link any related issue.

Releases are made by the maintainer. Publishing a GitHub release runs the gates again and publishes the four packages to npm with provenance, as [`docs/ci-and-hooks.md`](docs/ci-and-hooks.md) describes.

## Licence

By contributing, you agree that your contributions are licensed under the [MIT](LICENSE) licence that covers the project.
