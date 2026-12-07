# Security

> **Status:** the threat model for 2.0.0 and later. Every review in #48 is judged against it. Terms are defined in `GLOSSARY.md`. How to report a vulnerability, and which versions get fixes, is in `SECURITY.md`.

This document says what the library protects, against whom, and by which paths an attacker could reach it, for each part of the library and of the chain that builds, publishes and shows it. It ends with a scale for grading a finding and the risks the maintainer has accepted. It does not say whether the code is safe: the reviews decide that.

## What is protected

1. **The host page:** its DOM, its styles, its globals, its Content Security Policy and its main thread. The core and the add-ons run in other people's pages, with the same power as the page's own scripts. What the library promises the page is in `docs/architecture.md`, design principle 3, and in `docs/api-contracts.md`. What it may cost the main thread is in ADR-0015 and in `docs/algorithm.md`, *Performance rules*.
2. **Visitors' privacy.** What may leave the page, and when, is in the README's *Privacy*, ADR-0010 and ADR-0011: the core sends nothing and stores nothing, and the add-ons send names, numbers and, to Matomo, the page's title, only through the analytics tool already on the page and under its consent settings.
3. **The releases and the supply chain behind them:** the four npm packages under `@kntnt`, the script-tag files and `SRI.txt` attached to each GitHub release, and the files on the Pages site. They are published only from GitHub Actions, with npm trusted publishing and provenance (ADR-0013). A release that someone else made, or a file replaced after a release, runs on every site that loads the library without pinning a version and its SRI hash, and on every site that updates to it, the WordPress plugin's sites among them.
4. **The repository and its secrets:** `main`, the tags and releases, the workflows, the repository's settings, and the tokens a job is given: `GITHUB_TOKEN`, and the OIDC token that npm trusted publishing and Pages accept. The repository holds no npm token (`docs/ci-and-hooks.md`, *Publishing*).

## Against whom

The maintainer, anyone with write access to the repository, the site that installs the library and the scripts the site puts on its pages are trusted. The threat from them is that their accounts or machines are taken over (7).

1. **A hostile or compromised script on the page.** It runs with the page's power, as the library does, and the library cannot protect the page from it. What matters is whether the library gives it more than it already has, such as a way into another origin, to the visitor's data beyond the page, or to the releases. It can read and replace the branded namespace, call the measurer, dispatch the core's DOM events with any `detail`, and replace the analytics globals.
2. **Hostile `data-` attribute values.** A site often writes its script tags' attributes from settings, as the WordPress plugin does, and the person who changes a setting may not be allowed to add scripts. Every value is a string in the page's HTML, and reaches the library through `document.currentScript.dataset`.
3. **Hostile page content.** Text, the page's title and markup can come from people the site does not trust, such as commenters. The core reads the text root's text and layout, and the Matomo add-on and the overlay read `document.title`. Markup without any script can also put an element in a global's place: the browser exposes an element with `id="gtag"` as `window.gtag` (DOM clobbering).
4. **Hostile analytics globals:** `_paq`, `Matomo`, `gtag`, `dataLayer` or a renamed data layer, `google_tag_manager` and `google_tag_data`, whether a script replaced them, markup clobbered them, or they have a shape that Matomo's and Google's scripts never give them. The add-ons call functions found there.
5. **A malicious contributor or pull request.** A pull request can change any file, its workflows and tests included, and CI runs its code. A change can also look harmless and not be, for a reviewer to miss.
6. **A compromised dependency or action:** the dev dependencies in `package.json` and everything in `bun.lock`, Bun, the npm CLI, Playwright's Chromium, gitleaks, and the actions in `.github/workflows/` with the tools they fetch. Their code runs on developers' machines, in CI and in the publishing job, and the bundler's output is what ships. The core has no runtime dependencies.
7. **Stolen maintainer credentials:** the maintainer's GitHub account, npm account or machine. With them an attacker can push to `main`, publish a GitHub release, change a workflow or the repository's settings, or change the trusted publisher on npmjs.com. The defences are two-factor authentication, the npm settings in `docs/ci-and-hooks.md`, *Publishing*, and the rules for `main`, rather than the code.

## Paths

Each part says where its code runs, then lists its paths: from an attacker above, through what the part reads or writes, to what is protected. The files named are the places to check.

### Core

`packages/core/src`. The script-tag file `kntnt-engagement-metrics.min.js` is built from `iife.ts`, the ESM entry from `index.ts`. Both run in the host page's main thread.

- **Hostile `data-` attributes to the settings.** The script tag's attributes are read once, while the file runs (`iife.ts`, `boot()` in `boot.ts`, `parseDataset()` in `config.ts`): each name in `Config`, and `data-start`. Others are ignored. `resolveConfig()` in `config.ts` validates them as it does values from `createMeasurer()` and `configure()`. A value then reaches the DOM as a selector, the timer as a duration, the reports as a milestone, and the console in a warning that quotes it.
- **Hostile selectors to the main thread.** `root`, `text` and `exclude` go to `querySelector`, `querySelectorAll` and `closest()` (`findText()` and `excludedIn()` in `text.ts`), at start, at each `rescan()`, and with `observe` after each burst of changes in the text root. `closest()` runs for each text element and each of its parts. `isSelector()` in `config.ts` checks only that a selector parses.
- **Hostile page content to the main thread.** The core counts the letters of the text nodes in the text root (`partsOf()` in `text.ts`, `letters.ts`), and reads their layout in the geometry batch (`geometry.ts`, `clip.ts`) and in the covered-text check (`coverage.ts`). Text is counted, never parsed as markup. The work grows with the number of text elements, their parts and the elements around them, and an exception thrown there reaches the page's error handlers.
- **Markup or a script to the namespace.** `boot()` does nothing when `window.KntntEngagementMetrics` carries the brand `Symbol.for('kntnt-engagement-metrics')`. The brand tells the namespace from an element with `id="KntntEngagementMetrics"`. `Symbol.for()` gives every script on the page the same symbol, so a script can set the brand too.
- **A script on the page to the measurer.** The namespace's `measurer` lets any script call `stop()`, `reset()`, `rescan()`, `configure()`, `subscribe()`, `getMetrics()` and `inspect()`, which returns the text elements themselves and the settings (`measurer.ts`).
- **Reports to other scripts.** Each report is dispatched on `document` as `kntnt-engagement-metrics:milestone` or `kntnt-engagement-metrics:summary`, with the frozen report as `detail`, after the receivers (`createEmitter()` in `reporting.ts`). Any script can listen to them, and any script can dispatch events of the same types, which the add-ons' script-tag files take for reports. A receiver that throws is caught, and its error quoted in a warning.
- **The core to the page.** Whatever the core writes to the page must keep the promises of design principle 3: its one global is set in `boot.ts`, its listeners go through one `AbortController` in `measurer.ts` and `presence.ts`, its one timer is set in `measurer.ts`, and its warnings go through `warn.ts`.

### Matomo add-on

`packages/matomo/src`. The script-tag file `kntnt-engagement-metrics-matomo.min.js` is built from `iife.ts`, and the ESM entry `registerMatomo()` is in `index.ts`. Both run in the host page and share `connect()` in `connect.ts`.

- **Forged DOM events to Matomo.** The script-tag file takes its reports from the core's DOM events on `document` (`boot.ts`), so any script can hand it a `detail` of its own. It checks only that `detail.type` is set. `command()` in `send.ts` builds the event's action from `metric` and `value`. The ESM entry takes reports from `subscribe()` only.
- **Hostile analytics globals to the add-on.** `findMatomo()` in `tool.ts` reads `window.Matomo.initialized`, calls `Matomo.getAsyncTrackers()` and calls `window._paq.push()`, each in `try`/`catch`. `initialized === true` tells Matomo from an element with `id="Matomo"`. The add-on calls neither `getAsyncTracker()`, `getTracker()` nor a consent function (ADR-0011).
- **The page's title to Matomo's server.** Each event carries `document.title` as its name, read when the report arrives (`createSender()` in `send.ts`). A title may hold what a visitor or the site put in it, such as a search term or a name. It is the only text from the page that an add-on sends.
- **Reports before consent.** Reports wait in memory until Matomo has loaded and applied its settings, so that a Tag Manager container's consent settings hold for them too. They are dropped, with one warning, if Matomo is not ready when the page view ends (`send.ts`, `connect.ts`).
- **Loaded twice.** `Symbol.for('kntnt-engagement-metrics-matomo')` on `window` keeps a second copy from sending each event twice (`boot.ts`). Any script can set it first.

### GA4 add-on

`packages/gtag/src`. The script-tag file `kntnt-engagement-metrics-gtag.min.js` is built from `iife.ts`, and the ESM entry `registerGtag()` is in `index.ts`. Both run in the host page.

- **A hostile `data-measurement-id` to `send_to`.** The script-tag file reads it once, splits it at whitespace and uses the IDs as given (`boot.ts`, `createSender()` in `tool.ts`). The ESM option `measurementIds` is checked to be a list of strings. An ID that the page does not load makes Google load GA for it, past a site that holds GA back until the visitor consents (`index.ts`, ADR-0011).
- **Forged DOM events to GA4.** As for Matomo, the script-tag file takes any event of the core's types (`boot.ts`). `gtagEvent()` in `send.ts` builds the event's name from `metric` and `value`, and its parameters from `metrics` and `addedReadingTime`. A `detail` that is not a report is caught, with one warning.
- **Hostile analytics globals to the add-on.** On each send, `tool.ts` calls `window.gtag` if it is a function. Otherwise it pushes an `arguments` object to `window.dataLayer`, or to the layer named by the one key of `window.google_tag_manager` whose value has `subscribers`. It collects IDs from `google_tag_data.tidr.container[…].destinations` and from the keys of `google_tag_manager` that begin with `G-`. Each step checks the shape it reads, and the send is in `try`/`catch`. Markup can put an element in any of these globals' place.
- **Reports to Google.** The parameters are whole numbers, and neither the title nor any text is sent. GA adds what it adds to any event, such as the page's address.
- **Loaded twice.** As for Matomo, with `Symbol.for('kntnt-engagement-metrics-gtag')`.

### Overlay

`packages/overlay/src`. The script-tag file `kntnt-engagement-metrics-overlay.min.js` is built from `iife.ts`, and the ESM entry `registerOverlay()` is in `overlay.ts`. It is a developer tool, never to be loaded in production (`docs/architecture.md`, *Overlay*). It runs on the Pages site, in inspect mode on the demo and in check mode on the rough check's pages, and on developers' pages.

- **Hostile `data-mode` and `data-hotkey` to the overlay.** Both are read once (`boot.ts`). An unknown mode warns and falls back to inspect mode (`modeOf()` in `overlay.ts`), and the hotkey is compared with `KeyboardEvent.code`. 1.0.1 stopped inserting the hotkey as HTML (`CHANGELOG.md`, *Security*).
- **Markup or a script to the namespace.** The script-tag file shows the measurer in `window.KntntEngagementMetrics` only if the namespace carries the brand, and looks at `DOMContentLoaded` or `load` (`boot.ts`).
- **Page content to the overlay's DOM.** The overlay builds its DOM with `element()` in `dom.ts`, from properties and text, never with `innerHTML`, in a closed shadow root on its own element, `<kntnt-engagement-metrics-overlay>`, appended to the body (`overlay.ts`). It shows what `inspect()` gives: numbers, the names of reports, and boxes placed from the text elements' rects (`hud.ts`, `layer.ts`).
- **The overlay to the page's CSP.** Its styles go in a constructable stylesheet, or in a `<style>` element in the shadow root in a browser without one (`adopt()` in `dom.ts`). Its boxes are placed with `style.setProperty()` (`layer.ts`).
- **The page's address and title to the clipboard.** Check mode's result is JSON with `document.URL`, `document.title`, the metrics and the settings, which the reader copies with `navigator.clipboard.writeText()` or by hand (`record()` in `check.ts`). The rough check's pages ask readers to paste it into a public comment on #31.
- **The overlay to the measurer and the page.** Its sliders call `configure()` (`hud.ts`). While open, it calls `inspect()` every 250 ms (`inspect.ts`), outside the core's budget. It listens for `keydown` on `document`, and cancels the default action of Ctrl+Shift and the hotkey (`overlay.ts`).

### The build

On developers' machines and in every CI job.

- **A compromised dependency to developers' machines and CI.** `package.json` pins the dev dependencies to exact versions, as `bunfig.toml` makes `bun add` do, and `bun.lock` pins everything they depend on. CI installs with `--frozen-lockfile`, which refuses a lockfile that does not match `package.json`. Bun runs install scripts only for the dependencies it trusts: those in `trustedDependencies`, which `package.json` does not set, and Bun's own default list. The root's `prepare` script runs `lefthook install`. Lefthook then runs Biome, `tsc` and gitleaks before each commit, and `bun test` and the build before each push (`lefthook.yml`). gitleaks is not in `package.json`: each developer installs it, with Homebrew or from gitleaks' releases (`CONTRIBUTING.md`), and the hook runs the `gitleaks` on the `PATH`, or warns and lets the commit through when there is none.
- **A compromised dependency to the files that ship.** Each package's `build` script runs `tsc` and `bun build`, which bundles `src/index.ts` and minifies `src/iife.ts` into `dist/` (`packages/*/package.json`). What they write there is what npm and the releases ship. The add-ons and the overlay import only the core's types, and the core bundles its version from its `package.json`.
- **Pinned tools.** Bun's version is pinned in `.bun-version`, and every workflow installs it from there. Playwright downloads Chromium for the end-to-end tests and the budgets, which run in CI and on developers' machines but ship nothing.

### CI and release

`.github/workflows/` and `.github/scripts/`, on GitHub's runners.

- **A pull request to CI.** `ci.yml` runs on pushes to `main`, on pull requests to `main`, when `release.yml` calls it, and by hand. Each job runs the checked-out commit's code: its dependencies, tests, Playwright configs and scripts. A pull request from a fork gets a read-only token and no secrets from GitHub. The workflow's top-level `permissions` is `contents: read`, and every checkout sets `persist-credentials: false`. Its security jobs, `codeql`, `zizmor` and `osv-scanner`, run on the same events, from the start of the run, and each asks in its own block for `security-events: write` as well, to upload its findings to code scanning.
- **A job's values to its shell.** Steps take `matrix.scenarios` and `needs.budget-size.result` through `env`. `release.yml` reads the version from the packages' `package.json` and the tag from `GITHUB_REF_NAME`, and passes the version to later steps. The `budget` job reads the rows that the same run's `budget-cpu` jobs uploaded as artifacts (`tests/budget/cpu-table.ts`). Each security job hands its SARIF file to `.github/scripts/security-findings.sh`: `codeql` and `zizmor` take its path from their actions' outputs through `env`. The script reads the findings with `jq` and writes the high and critical ones as workflow commands, which annotate the run, and as a table in the job's summary. A finding's message can quote the scanned files, which a pull request controls: the script keeps it to one line, escapes it as workflow commands need, and escapes `|` in the table. `SECURITY_FINDINGS` at the top of `ci.yml` decides whether such a finding fails the job. It is `warn`, so none does until #51 sets it to `fail`.
- **A compromised action to the jobs.** Each action is pinned to a commit SHA, with its tag in a comment: `actions/checkout`, `oven-sh/setup-bun`, `actions/setup-node`, `actions/upload-artifact`, `actions/download-artifact`, `actions/upload-pages-artifact`, `actions/deploy-pages`, `actions/attest-build-provenance`, `github/codeql-action` (`init`, `analyze` and `upload-sarif`), `zizmorcore/zizmor-action`, `google/osv-scanner-action` and `ossf/scorecard-action`. `.github/dependabot.yml` updates them once a week. It lists no other ecosystem, so it updates no npm dependency. The security actions fetch the tools they run: zizmor's action installs zizmor from PyPI, checked against hashes in the action's own files, gives it the job's `GITHUB_TOKEN` for its online audits, and uploads its findings with an `upload-sarif` that it pins itself. osv-scanner's and Scorecard's actions run container images from `ghcr.io`, which they name by tag.
- **`main` to the weekly score.** `scorecard.yml` runs OpenSSF Scorecard on `main` every Monday, and by hand. Scorecard's action runs only on the default branch, and no push or pull request starts the workflow. Its top-level `permissions` is `contents: read`. Its one job asks for read access to actions, checks, contents, issues and pull requests, which Scorecard's action reads through GitHub's API with the job's `GITHUB_TOKEN`, and for `security-events: write`, to upload the findings to code scanning. It does not publish the results to OpenSSF's API, so it asks for no `id-token: write`.
- **A release to npm and to the release's files.** `release.yml` runs when a GitHub release is published, or by hand, where a dry run is the default and a run without it on the release tag publishes. The `version` job checks that the tag is `v` and the packages' version, except in a dry run. The `ci` job calls `ci.yml`, and grants it `contents: read` and `security-events: write`, the most its jobs can ask for, since a called workflow gets no more than its caller grants. Both jobs below run after the `ci` job. A dry run, on any branch or tag, runs the `dry-run` job, which builds and packs the packages and stops at `npm publish --dry-run`, with `contents: read` and no `id-token`. The `publish` job alone holds `contents: write` and `id-token: write`, and runs only to publish for real: when a release is published, or by hand with the dry run off on a tag that begins with `v`. `tests/workflows/release.test.ts` checks which jobs each kind of run starts, and with which permissions. In the `publish` job it installs the dependencies, builds, publishes each package with `npm publish --provenance`, authenticated by trusted publishing, and attaches the four script-tag files and `SRI.txt` to the release with `gh release upload --clobber`, which replaces files of the same name. A version already on npm is skipped, as when a failed run is re-run, so before it publishes anything, `.github/scripts/compare-with-npm.sh` compares each script-tag file that this run built with the one in npm's tarball of a version already there, and fails the run on any difference (`tests/workflows/compare-with-npm.test.ts`). Before it attaches the files, `actions/attest-build-provenance` attests the four files and `SRI.txt`, with `attestations: write`, which only this job asks for: each attestation names the workflow run and the commit that built the file, and is signed with the job's OIDC token, so that `gh attestation verify` can check a release's files whatever later happens to the release. No cache reaches the job that holds the OIDC token. CI's jobs, the release run's own included, run every dev dependency and can write to the Actions cache, and a run restores what its own ref and the default branch saved. The `publish` job therefore sets `cache-mode: none`, which GitHub enforces through the job's cache token, whatever a step asks for. Its steps ask for no cache either: `setup-bun` downloads Bun with `no-cache: true`, and `setup-node` has its package-manager cache off. `tests/workflows/caches.test.ts` fails if a job whose output is published or deployed does not set `cache-mode: none`, or has a step that can restore a cache: `setup-bun` without `no-cache: true`, `setup-node` with its package-manager cache on, or `actions/cache`. Such a job is one that holds `id-token: write`, `contents: write` or `pages: write`, in any workflow, and every job it needs, as the `publish` job needs the `version` job and the Pages `deploy` job needs the `build` job. The `publish` job runs in the `release` environment, whose rules on GitHub, such as a required reviewer and the tags it may run on, are settings of the repository. The trusted publisher, the environment it names, two-factor authentication and the ban on tokens are settings on npmjs.com (`docs/ci-and-hooks.md`, *Publishing*).
- **A push to `main` to everything.** Work lands on `main` without pull requests (`AGENTS.md`, *Conventions*). A push to `main` changes CI, the Pages site at once, and the next release. The rules for `main` and for release tags, and the `github-pages` and `release` environments, are settings on GitHub, not files in the repository (`docs/ci-and-hooks.md`, *Publishing* and *Branch protection*).
- **A secret to the history.** The repository holds no secret that CI needs. A secret committed by mistake stays in the git history, also after it is removed from the files. Before each commit, lefthook's pre-commit hook runs gitleaks on the staged changes, where it is installed (see *The build*), and stops the commit on a secret without printing it. A `gitleaks:allow` comment on a line lets it through, and `--no-verify` skips the hook. GitHub's secret scanning and push protection are settings on GitHub, not files in the repository.

### The Pages site

`https://kntnt.github.io/kntnt-engagement-metrics/`, built and deployed by `pages.yml`.

- **`main` to the site.** `pages.yml` builds on each push to `main`, and by hand. It serves `demo.html` as `index.html`, the `rough-check/` directory, and the core's and the overlay's script-tag files as built from `main`, not from a release. Its `deploy` job alone holds `pages: write` and `id-token: write`, in the `github-pages` environment. It publishes what the `build` job built, so no cache reaches either job: both set `cache-mode: none`, and the build downloads Bun with `no-cache: true`, as the release's `publish` job does (see *CI and release*).
- **The address to the pages' scripts.** The pages load only their own files: the core and the overlay, and on the rough check's pages also `log.js` and `ruler.js`. `ruler.js` reads `?ruler` from the address. The demo runs the overlay in inspect mode, and the rough check's pages run it in check mode, with `data-reading-speed` on the core's tag on the Swedish pages. The pages set no Content Security Policy.
- **A reader's data to a public issue.** `log.js` records when and where the page scrolls, the window's size, clicks on the overlay and when the page is hidden, and copies them with the page's file name to the clipboard when the reader asks. The overlay's check mode copies the page's address, its title and the settings (see *Overlay*). The rough check's pages ask readers to paste the overlay's JSON into a public comment on #31.
- **The shared origin.** The site's origin, `https://kntnt.github.io`, is shared with every other Pages site of the Kntnt organisation that has no domain of its own. A script on any of them runs in the same origin as the others.

## Outside the model

- **The WordPress plugin,** reviewed against this model in its own repository (Kntnt/kntnt-engagement-metrics-wp#2). It writes the script tags and their `data-` attributes, and escaping them is its part.
- **The analytics tools,** Matomo, Google Analytics and Google Tag Manager, their servers, and how they handle consent.
- **A visitor who changes their own metrics,** by scrolling or with a script in their own browser. The metrics estimate reading (ADR-0002) and prove nothing, and a visitor controls their own browser.
- **A script on the page that sends false events to the analytics tool directly.** It needs nothing from the library.
- **`legacy/2018/`,** which is neither built nor shipped.
- **Browsers older than the baseline,** in which the library does nothing (ADR-0005).

## Severity

Grade a finding by what an attacker gains through it, against what they must already control to use it. What a script on the page could do anyway gains it nothing. Where a finding fits two grades, take the higher. The maintainer sets the final grade (#51).

- **Critical:** someone without access to the repository, npm or the site gets code to run on sites that use the library, or in the jobs that build and publish it. Examples:
  - a release, an npm version or a release file that the maintainer did not make;
  - a secret in the repository or its history that allows one;
  - a pull request, an issue or a comment that starts a job with write access or the OIDC token;
  - text that a visitor can put on a page, such as a comment, or the page's title, that the library runs as script.
- **High:** someone with less power than a script on the page gets that power, or visitors' privacy is breached on every site that uses an add-on. Examples:
  - a `data-` attribute value, set by someone who may change a CMS setting but not add scripts, that runs as script;
  - markup without script, such as an element whose `id` clobbers a global, that makes the library run code or send data;
  - an add-on that sends more than ADR-0010's names and numbers and Matomo's title, or sends before the tool's consent settings allow;
  - input from a visitor, or page content, that hangs or crashes every page that loads the library.
- **Medium:** the library breaks a promise to the host page, with harm that the site or its visitors notice, but no attacker gains code or data; or a gap that would turn a later mistake into a high or critical finding. Examples:
  - an exception thrown into the page, a global beyond the namespace, a style written to the page, or a site forced to loosen its CSP;
  - the main thread held far beyond ADR-0015's budgets on a realistic page;
  - a job with more permission than it needs, an action not pinned to a SHA, or a build that does not use the lockfile;
  - script that a link can run on the Pages site. It is high if another Pages site on the shared origin keeps data or sign-ins there.
- **Low:** hardening, and findings that give an attacker nothing they did not already have. Examples:
  - a script on the page that forges reports, stops the measurer or sets the brand before the library loads, since it could push to the analytics tool or remove the script tag itself;
  - a warning that quotes a hostile setting in the console;
  - a page slowed by a setting that only the site can make.

**The overlay** is never to be loaded in production, so a finding in it is graded one step lower than the same finding in the core would be. On the Pages site, where it runs, a finding is graded as one on the Pages site.

## Accepted risks

None yet.

A risk is listed here only when the maintainer accepts it, with the finding, its grade, the reason and the date. An agent never accepts a risk (#48).
