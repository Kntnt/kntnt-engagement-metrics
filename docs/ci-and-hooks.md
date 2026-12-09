# CI and Git hooks

This document describes the automated quality gates that run both locally (Git hooks) and remotely (GitHub Actions CI).

## Local Git hooks (lefthook)

[Lefthook](https://github.com/evilmartians/lefthook) runs the checks in `lefthook.yml` in the repo root. The Git hooks that run it, `pre-commit` and `pre-push`, are in `.githooks/`, version-controlled like its config and shared with all contributors.

### Setup (once per checkout)

Lefthook is listed in `devDependencies`, so `bun install` installs it. The `prepare` script then runs `.githooks/install.sh`, which points Git's `core.hooksPath` at `.githooks`:

```bash
bun install    # installs lefthook and runs "prepare" → .githooks/install.sh
```

- **Each checkout runs its own lefthook.** Git runs a hook from the top of the working tree, so a worktree runs its own `.githooks` and the lefthook in its own `node_modules`. Run `bun install` in a new checkout or worktree before its first commit: without lefthook, the hooks stop the commit and the push, and say so.
- **Only the main checkout sets the path.** A linked worktree shares the main checkout's Git configuration, so a `bun install` there leaves it alone. Before #59, `lefthook install` wrote hooks into the shared `.git/hooks` that named the lefthook of the checkout that installed them last, and let a commit through unchecked once that checkout was gone. `install.sh` removes such hooks.
- **The hooks never let lefthook write its own.** They run `lefthook run` with `--no-auto-install`, which keeps it from writing hooks that name one checkout's lefthook in place of these.

`tests/hooks/hooks.test.ts` tests the hooks and `install.sh` in a throwaway repository.

### What the hooks do

| Hook | When it runs | What it checks | Blocking? |
|------|-------------|----------------|-----------|
| `pre-commit` | Before each commit is saved | Biome lint + typecheck + gitleaks on the staged changes (parallel) | Yes — commit aborts on failure |
| `pre-push` | Before `git push` sends to remote | Unit tests + build (sequential) | Yes — push aborts on failure |

### Secrets in the pre-commit hook

The `secrets` command runs [gitleaks](https://github.com/gitleaks/gitleaks) on the staged changes, as `gitleaks git --pre-commit --staged --redact`, so that a token or a key is caught before it is in a commit (#49). It stops the commit on any finding, and says where it is without printing the secret.

- **Without gitleaks,** the hook prints one warning and lets the commit through, so that nobody is stopped from committing by a missing tool. `CONTRIBUTING.md` says how to install it. To make a missing gitleaks stop the commit instead, change the `exit 0` in `lefthook.yml`.
- **The hook runs only where it is installed,** and `--no-verify` skips it. GitHub's push protection refuses a push that holds a known kind of secret whether or not the hook ran, but whoever pushes can bypass it by giving a reason, which leaves an alert. Every account's own push protection, on by default, does this for the secrets of GitHub's partners, such as GitHub's and npm's tokens. The repository's own push protection, which also covers the repository's other pushers and raises alerts, is on as well (see *Security settings*, below). GitHub does not offer the repository its scan for generic patterns, such as private keys or passwords in connection strings, so only the hook looks for those.
- **A false alarm,** such as a test's fake token, is let through with a `gitleaks:allow` comment on its line.

### Skipping hooks (escape hatch)

If you must bypass a hook temporarily (e.g., WIP commit):

```bash
git commit --no-verify -m "WIP: work in progress"
```

Use sparingly — CI will still catch problems.

## GitHub Actions CI

> **Status:** this section specifies the target for 2.0.0. All the jobs are in place. The size check measures the core's IIFE file, `packages/core/dist/kntnt-engagement-metrics.min.js`. Locally, `bun run budget` runs both budgets, the CPU budget's scenarios one after another.

The workflow `.github/workflows/ci.yml` runs on every push to `main` and on every pull request targeting `main`. The release workflow calls it (`workflow_call`), and it can be started by hand on any branch (`workflow_dispatch`, see *Measuring a branch on CI*).

### Hardening

- **Actions are pinned to commit SHAs,** with the tag in a comment (`uses: actions/checkout@<sha> # v4`). Dependabot updates them, and the dependencies in `bun.lock`, once a week, and proposes a version only once it has been out for 7 days (`.github/dependabot.yml`). Bun itself resolves no version younger than that (`minimumReleaseAge` in `bunfig.toml`).
- **Bun is pinned in `.bun-version`,** which CI's jobs pass to `oven-sh/setup-bun` as `bun-version-file`. setup-bun runs the Bun it downloads without checking any digest, so the jobs whose output is published or deployed, the release's `publish` and `dry-run` jobs and the Pages build, do not use it. They download `bun-linux-x64.zip` themselves and check it against the SHA-256 that Bun's release lists in `SHASUMS256.txt`, kept beside the version in `release.yml`'s `env` and in the Pages build's step. For those jobs, Bun's version is thus changed in two places: in `.bun-version`, and with its SHA-256 in `release.yml` and `pages.yml`. `tests/workflows/pins.test.ts` keeps them in step: it fails when such a job uses setup-bun, when its `BUN_SHA256` is not a SHA-256, or when its `BUN_VERSION` is not the version in `.bun-version`.
- **Other tools are pinned in the workflows,** where Dependabot does not update them: Node by its exact version in `release.yml`, osv-scanner's binary by its version and SHA-256 in `ci.yml`, and Scorecard's container image by its digest in `scorecard.yml`. Their actions run images named by tag, so the workflows do not use them. Change these pins by hand, as each one's comment says. `tests/workflows/pins.test.ts` fails on an image named by tag, a download without a SHA-256 check, or a Node version that is not exact.
- **Every `bunx` says `--no-install`,** in the Git hooks, the scripts and the workflows. Without it, `bunx` installs a tool missing from `node_modules` from npm, at its latest version and outside `bun.lock`, under the name it was called by, which need not be the tool's: `bunx biome` in a worktree without `node_modules` ran `biome`, an unrelated package. `tests/dependencies/bunx.test.ts` fails on a `bunx` without it.
- **A job whose output is published or deployed installs without scripts,** with `bun install --frozen-lockfile --ignore-scripts`: the release's `publish` and `dry-run` jobs and the Pages build. The build needs no install script, and the root's `prepare` script and lefthook's own `postinstall` would otherwise run a tool that only sets up Git hooks in the job that holds the OIDC token. `tests/workflows/install-scripts.test.ts` fails on such a job that installs with scripts.
- **Every workflow has a top-level `permissions: contents: read`.** A job that needs more asks for it in its own block, with a comment on why. Only the jobs that upload findings to code scanning ask for `security-events: write`.
- **A called workflow gets no more permissions than its caller grants,** so `release.yml`'s `ci` job grants `security-events: write` for `ci.yml`'s security jobs. Without it, the release workflow would not start. A job added to `ci.yml` that asks for a new permission needs it there too.

### Pipeline

The `check` job runs first. `e2e`, `budget-size` and the four `budget-cpu` jobs run after it, in parallel, and `budget` runs once the budget jobs are done. The security jobs, `codeql`, `zizmor` and `osv-scanner`, need nothing from `check` and run alongside it from the start, so they add no time to the others.

#### Job 1: `check`

1. Install Bun.
2. `bun install --frozen-lockfile`.
3. `bun run lint`, `bun run typecheck` and `bun test`.
4. `bun run build`.

#### Job 2: `e2e`

1. Install Bun and the dependencies.
2. `bunx --no-install playwright install chromium`.
3. `bun run test:e2e`, which builds all four packages and then runs Playwright.

#### Job 3: `budget-size`

1. Install Bun and the dependencies.
2. `bun run budget:size`, which builds the core and checks the gzipped size of its IIFE file.

#### Jobs 4 to 7: `budget-cpu`

The CPU budget's six scenarios (`docs/testing-strategy.md`, *Budgets*) take about 16 minutes one after another, their counting runs included. A matrix shares them out over four machines, so that the budget takes less than 10 minutes of wall-clock time: load and idle, reading and fast scrolling, the carousel, and the app shell, each about 3.5 to 4.5 minutes after some 2 minutes of setup. Each machine measures its scenarios with and without the library, alternating, and no run is compared with a run on another machine. The jobs run on `ubuntu-26.04`, named by its version rather than `ubuntu-latest` as the other jobs are, because the limits and ceilings were set there (#62): another system is another machine to measure on, and moving the budget to one is the maintainer's decision, with limits and ceilings set again. Each job:

1. installs Bun and the dependencies, builds, and runs `bunx --no-install playwright install chromium`;
2. runs Playwright on `tests/budget/` with `--grep` for its scenarios, which also runs each scenario's counting run, and fails when a scenario exceeds its time limit or a ceiling on its counts;
3. keeps its rows, with the times and the counts, which the reporter writes to the file that `CPU_RESULTS` names, as an artifact.

#### Job 8: `budget`

Once `budget-size` and every `budget-cpu` job are done, also when one has failed, it gathers the rows and prints them as one table, with `bun tests/budget/cpu-table.ts`, in the log and in the job's summary. It needs no dependencies. Below the table it names any scenario that no machine measured, and any limit or ceiling that a scenario exceeds, and then it fails. It also fails when the `budget-size` job did, so that requiring it requires both budgets.

**Both budgets are requirements** (ADR-0015). A core over the size limit fails the `budget-size` job, and a scenario over its time limit, or a count over its ceiling, fails its `budget-cpu` job. Either fails the `budget` job, and so stops `main` and a release. The agent stops and raises it with the maintainer, with the figures, and neither optimises on its own nor raises a limit or a ceiling.

#### Jobs 9 to 12: the security jobs

They look for security problems in the code, the workflows and the dependencies (#49). Each uploads all its findings to code scanning, under the repository's **Security** tab, and then `.github/scripts/security-findings.sh` lists them as annotations on the run and in the job's summary: the high and critical ones first, and the lower ones as warnings, in a table of their own. High or critical is GitHub's measure: a security severity of 7.0 or more, which CodeQL and osv-scanner give their rules, or zizmor's own severity High.

- **`codeql`,** once for `javascript-typescript` and once for `actions`: CodeQL's `security-extended` queries, without a build, on the packages' source, the tests, the pages and the workflows. It leaves out `legacy/`, which is outside the threat model in `docs/security.md` and neither built nor shipped, but scans the tests, which run in CI. Its default filters leave out the built `*.min.js` files, which are built from the source it reads.
- **`zizmor`:** audits the workflows and `dependabot.yml`, with its online audits, such as for actions with known vulnerabilities.
- **`osv-scanner`:** looks up every package in `bun.lock` in the OSV database, with osv-scanner's binary from its release, checked against its SHA-256. GitHub's dependency graph does not read `bun.lock`, so Dependabot raises no alerts for it, and this job does.

**A high or critical finding fails its job,** and so stops `main` and a release, because `SECURITY_FINDINGS`, at the top of `ci.yml`, is `fail`. Lower grades only warn. Until #51 had fixed the findings that #49 found, it was `warn`, and every finding only warned. The jobs judge the findings in their SARIF files, not the alerts dismissed on GitHub, so a finding the maintainer accepts is then left out in the tool's own configuration, such as `osv-scanner.toml`, with the reason.

A job still fails when its tool cannot run, as when osv-scanner fails without writing its results.

### OpenSSF Scorecard, once a week

The workflow `.github/workflows/scorecard.yml` runs [OpenSSF Scorecard](https://scorecard.dev) on the repository every Monday, and can be started by hand with `gh workflow run scorecard.yml`. It runs Scorecard's container image by its digest, with the inputs its action would pass. Scorecard's action runs only on the default branch, so the workflow cannot be tried on another one. It scores the supply chain: the rules for `main`, pinned actions, token permissions, signed releases, known vulnerabilities and more (#49). Each check that scores below 10 is a finding in code scanning, and the run fails only when Scorecard cannot run. The results are not published to OpenSSF's API, which only a badge needs.

### Measuring a branch on CI

Work lands on `main` without pull requests, so an agent that wants CI's figures for a change before it lands starts CI by hand on its branch. The run has every job of a push, the budget jobs included, and the `budget` job's summary shows the table. A run that fails the CPU budget shows that the branch would fail it on `main`. One run's CPU figures vary by several milliseconds, so start three, and judge by the table of their medians (`docs/testing-strategy.md`, *Budgets*):

```bash
# Push the branch first: CI runs what is on GitHub.
gh workflow run ci.yml --ref <branch>           # three times
gh run list --workflow ci.yml --branch <branch> --event workflow_dispatch --limit 3
gh run watch <run-id>                           # until each is done

# Each run's rows into a directory of its own, outside the checkout.
gh run download <run-id> --pattern 'cpu-results-*' --dir <dir>/<run-id>
bun tests/budget/cpu-median.ts <dir>/<run-id-1> <dir>/<run-id-2> <dir>/<run-id-3>
```

The artifacts are kept for 7 days. `cpu-median.ts` names any scenario that a run lacks, because a machine failed, and exits with 1; re-run that run's failed jobs (`gh run rerun <run-id> --failed`) and download it again.

### Publishing

The workflow `.github/workflows/release.yml` runs when a GitHub release is published (ADR-0013). It:

1. checks that the release tag equals the version in every `package.json`, and that the tagged commit is on `main` (`.github/scripts/on-main.sh`). The second check stops a release from a commit that is not on `main` by mistake, such as a tag pushed before `main` was fast-forwarded to it. It does not stop someone with the maintainer's account, because the workflow comes from the tagged commit;
2. runs `check`, `e2e`, the budget jobs and the security jobs, by calling `ci.yml` through `workflow_call`, so that a job added to CI also gates every release;
3. compares each package whose version is already on npm, as this run packs it with `npm pack`, with npm's tarball, every file of it, the IIFE file, the ESM entry, the declarations and the manifest, and fails on any difference (`.github/scripts/compare-with-npm.sh`). The tarball is not all that npm serves, so the step checks two things more, and fails, saying why, unless both hold:
   - **npm's own manifest** of the version is the packed `package.json`, in the fields that npm installs by, such as the dependencies, the peer dependencies, the scripts and the platforms it may be installed on. npm installs a package by that manifest, not by the `package.json` in its tarball, and a version published by hand can have a manifest that differs from its tarball's;
   - **npm's provenance** of the version, which the step reads from npm's registry, names `Kntnt/kntnt-engagement-metrics`, `.github/workflows/release.yml` and the release's tag, `refs/tags/v<version>`, and the tarball that npm serves. Someone with the maintainer's npm account could have published the same files by hand, and only the provenance tells such a version from one that this workflow published.

   It takes a version to be missing from npm only when npm answers so (`E404`), and fails when npm cannot answer, as in an outage. It lists the versions it found on npm;
4. publishes the four packages, core first, but for the versions that step 3 listed, with `npm publish --provenance`, authenticated with npm trusted publishing (OIDC, `permissions: id-token: write`). No npm token exists in the repository;
5. writes the four IIFE files' SRI hashes to `SRI.txt` with `.github/scripts/sri.sh`, which fails the run rather than write a hash that is not a SHA-384, since a browser ignores such a hash, and attests the four files and `SRI.txt` with `actions/attest-build-provenance`, so that anyone can check where each was built (see *Checking a release's file*, below);
6. attaches them to the release.

A version already on npm is skipped, so a run that failed halfway can be re-run. Step 3 has then found npm's package to be the one this run would have published, published by this workflow at the release's tag, and the files attached to the release, which this run built, to be npm's. Step 4 does not ask npm again, so a version that appears on npm after step 3 is not skipped uncompared: step 4 publishes it, npm refuses, and the run fails.

**Checking a release's file.** Anyone can check that a script-tag file attached to a release is the one that `release.yml` built for it under that name, whatever has happened to the release since. Download the file and the release's `SRI.txt` to one directory, and run these commands there, with `<version>` the release's version and `<file>` the file's name in the release:

```sh
gh attestation verify SRI.txt --repo Kntnt/kntnt-engagement-metrics --signer-workflow Kntnt/kntnt-engagement-metrics/.github/workflows/release.yml --source-ref refs/tags/v<version> &&
gh attestation verify <file> --repo Kntnt/kntnt-engagement-metrics --signer-workflow Kntnt/kntnt-engagement-metrics/.github/workflows/release.yml --source-ref refs/tags/v<version> &&
grep -qxF "<file> sha384-$(openssl dgst -sha384 -binary <file> | openssl base64 -A)" SRI.txt &&
echo "<file> is the file of that name in release v<version>."
```

The last line prints its message only when all three checks before it pass, and the file is the release's only then:

- **The first two** check that `release.yml` built `SRI.txt` and the file at the release's tag. With `--repo` alone, `gh attestation verify` accepts a file that any run in the repository attested, such as the file of the same name from an older release: `--signer-workflow` holds it to `release.yml`, and `--source-ref` to the release's tag.
- **The third** checks that the file's SHA-384 is the one `SRI.txt` lists for the file's name. `gh attestation verify` finds a file's attestation by its bytes and never looks at its name, and a release attests all its files in one run, at one tag. Without this step, a genuine file of the release passes under another file's name, such as the overlay under the Matomo add-on's, which would then run the overlay in production. The step trusts `SRI.txt` only because the first command verified it.

Running the workflow by hand (`workflow_dispatch`) is a dry run by default, on any branch or tag. After the same checks, its `dry-run` job builds and packs the packages, stops at `npm publish --dry-run` and attaches nothing. Its token can only read the code, and it has no OIDC token. To publish for real by hand, turn the dry run off and run the workflow on the release tag. Only the `publish` job holds `id-token: write` and `contents: write`, and it runs only then and when a release is published. `tests/workflows/release.test.ts` checks which jobs each kind of run starts.

**Manual setup by the maintainer on npmjs.com,** for each of the four packages, on its settings page (`https://www.npmjs.com/package/<name>/access`):

1. **Once, at any time:** under **Publishing access**, choose **Require two-factor authentication and disallow tokens**, then click **Update Package Settings**. This does not affect trusted publishing.
2. **On the day of the first release from GitHub Actions, not earlier:** under **Trusted Publisher**, choose **GitHub Actions** and enter `Kntnt`, `kntnt-engagement-metrics` and `release.yml`. All fields are case-sensitive. The environment, `release`, is added once it has been set up on GitHub (below).
   - Allow `npm publish`. A trusted publisher created after 2026-09-03 allows only `npm stage publish` unless told otherwise.
   - Leave `npm dist-tag` off.
   - Publish the release within 2 days. npm lets a new trusted publisher expire if it has not published by then.

npm checks none of these fields when they are saved. A mistake shows up only when the release is published, usually as `E404` or `ENEEDAUTH`. The `repository.url` in each `package.json` must match the GitHub repository exactly, as it does now.

**The `release` environment.** The `publish` job runs in the environment `release`, so that rules on GitHub decide which runs may publish, and npm accepts only those. GitHub created the environment, without any rules, the first time the job ran. The maintainer set it up on 2026-12-09 (#56), as follows, which is also how to set it up again:

1. **On GitHub,** under **Settings → Environments**, open `release`, or create it with **New environment**:
   - under **Deployment protection rules**, tick **Required reviewers**, add the maintainer, leave **Prevent self-review** off, so that the maintainer can approve a release they started, and click **Save protection rules**;
   - under **Deployment branches and tags**, choose **Selected branches and tags**, and add a rule of the type **Tag** with the pattern `v*`.
2. **On npmjs.com,** for each of the four packages, edit the trusted publisher under **Trusted Publisher** and enter `release` as the environment.

Every release therefore waits for the maintainer to approve the `publish` job, under **Review deployments** on the run's page, and runs it only on a tag that begins with `v`. npm accepts a token only from a job in that environment. A mistake in step 2 shows up, as above, only when the next release is published.

### Branch protection (manual setup on GitHub)

Two rulesets, under **Settings → Rules → Rulesets**, set up by the maintainer on 2026-12-09 (#56):

- **`main`,** on the default branch. It blocks force pushes and deletion, and lets `main` move only to a commit on which these checks have passed, in the same run's jobs or on another branch first, with **GitHub Actions** as each check's source, so that no other app can report a check of the same name: `Lint, typecheck, test & build` (the `check` job), `Integration tests (Playwright)` (`e2e`), `CPU budget table` (`budget`), `CodeQL: javascript-typescript`, `CodeQL: actions`, `zizmor` and `osv-scanner`. It also requires branches to be up to date. A check is named by its job's `name`, not the job's id. `budget` runs only once every other budget job is done, and fails when one of them does, so requiring it covers them. The security jobs fail on a high or critical finding.
  - **The role Repository admin may always bypass it.** The maintainer chose this: agents push with the maintainer's account, so work lands on `main` as before, and GitHub says that the push bypassed the rule. The rule stops every other account and app. A release is gated anyway: `release.yml` runs all of CI before it publishes.
- **`release tag`,** on the tags `v*`. Only the maintainer's account may create, move or delete such a tag, so that no other token, such as an app's, can make or move a release.

The plugin's repository, `Kntnt/kntnt-engagement-metrics-wp`, has the same `release tag` ruleset, since a release there updates the sites that run the plugin.

### Security settings (manual setup on GitHub)

Three settings that the repository's files rely on, free for a public repository, under the repository's **Settings → Advanced Security**. The maintainer turned them on on 2026-12-09 (#56), here and in the plugin's repository:

- **Private vulnerability reporting.** `SECURITY.md` asks for reports through it, and without it a reporter has no private way to send one.
- **Secret scanning.** It raises an alert for a known kind of secret anywhere in the repository and its history, with the commit it came in. GitHub does not offer this repository its scan for generic patterns, such as private keys or passwords in connection strings: the pre-commit hook's gitleaks looks for those.
- **Push protection.** It refuses a push that holds a known kind of secret, from anyone who pushes, whether or not the pre-commit hook ran. A pusher can bypass it by giving a reason, and the bypass leaves an alert.

Turning them on detached the repository from the organisation's "Legacy" configuration, which kept secret scanning and push protection off.

Other settings, also turned on on 2026-12-09 (#56):

- **Actions,** under **Settings → Actions → General**, here and in the plugin's repository: the default `GITHUB_TOKEN` can only read, though every workflow sets its own permissions; GitHub Actions cannot create or approve pull requests; and every action must be pinned to a full-length commit SHA, as every workflow already pins them, including the actions that the composite actions call.
- **The Kntnt organisation** requires two-factor authentication of its members and outside collaborators. It does not require the secure methods only: the maintainer keeps SMS.
- **The Claude GitHub App** is suspended in the organisation. It could push, change workflows and start runs in every repository, and nothing used it. It can be resumed under the organisation's **Settings → GitHub Apps**, which `@claude` in issues and pull requests, Claude Approvals and Claude Code on the web need.
- **gitleaks** is installed on the maintainer's Mac, so the pre-commit hook scans instead of warning.

Immutable releases stay off, by the maintainer's decision in #56: a version on npm can never be replaced, the release's files are attested, and `release.yml` attaches the files after the release is published, which an immutable release refuses.

### `--frozen-lockfile`

CI installs with `bun install --frozen-lockfile`, so `bun.lock` must be committed and up to date. Everyone tests against the same dependency versions.

## How hooks and CI relate

Hooks and CI serve different purposes:

- **Hooks** are a local convenience. They catch problems early, before code leaves your machine. They reduce the feedback loop from "push → wait for CI → see failure" to "commit → instant failure".
- **CI** is the authoritative gate. It runs in a clean environment, unaffected by local machine quirks. It is what determines whether a PR can be merged.

Hooks can be skipped; CI cannot. This is by design — sometimes you need to push incomplete work to a branch. CI only blocks merging to `main`.
