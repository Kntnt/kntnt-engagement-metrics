# Kntnt Engagement Metrics — AI Agent Instructions

This file is the single source of truth for AI coding agents working on this project. Claude Code imports this via `CLAUDE.md`; other agents (Copilot, Cursor, Codex, etc.) read it directly.

## Project summary

A lightweight TypeScript library that estimates how long, and how much of a page's text, a visitor actually read. The core reports milestones and summaries, and add-ons pass them on to Matomo and GA4.

**2.0.0 is a rewrite from scratch (ADR-0001),** and `docs/` specifies it. Use the terms in `GLOSSARY.md`. Before working in an area, read the ADRs in `docs/adr/` that touch it, and raise any conflict with the specification or an ADR instead of silently departing from it.

## Repository structure

```
kntnt-engagement-metrics/
├── packages/
│   ├── core/       → @kntnt/engagement-metrics (zero dependencies)
│   ├── matomo/     → @kntnt/engagement-metrics-matomo
│   ├── gtag/       → @kntnt/engagement-metrics-gtag
│   └── overlay/    → @kntnt/engagement-metrics-overlay
├── docs/        → Detailed specifications (READ THESE before coding)
│   ├── architecture.md       → System architecture and design principles
│   ├── algorithm.md          → Complete measurement algorithm specification
│   ├── api-contracts.md      → Public API types and contracts
│   ├── coding-conventions.md → Style guide and project conventions
│   ├── addon-development.md  → How to build analytics add-ons
│   ├── testing-strategy.md   → Test levels, scenarios, and CI setup
│   ├── ci-and-hooks.md       → Git hooks (lefthook) and GitHub Actions CI
│   └── security.md           → Threat model and severity scale for security reviews
├── CLAUDE.md       → Claude Code config (imports this file + docs refs)
├── AGENTS.md       → This file
├── CONTRIBUTING.md → How humans contribute: setup, gates, pull requests
├── SECURITY.md     → How to report a vulnerability; supported versions
└── README.md       → Human-facing documentation
```

## Before you start coding

If you are Claude Code: the `docs/` files are already loaded via `@import` in `CLAUDE.md` — do NOT re-read them.

All other agents: read the relevant files in `docs/` before writing any code:

1. **Always read first:** `docs/architecture.md` for the overall design.
2. **For core work:** `docs/algorithm.md` + `docs/api-contracts.md`.
3. **For add-on work:** `docs/addon-development.md`.
4. **For all code:** `docs/coding-conventions.md`.
5. **For testing:** `docs/testing-strategy.md`.
6. **For CI/hooks:** `docs/ci-and-hooks.md`.
7. **For security work:** `docs/security.md`.

## Technology stack

| Tool | Version | Purpose |
|------|---------|---------|
| TypeScript | ^7.0 | Language (strict mode, ES2022 target) |
| Bun | `.bun-version` | Package manager, bundler, test runner. CI uses the pinned version; install the same locally |
| Biome | ^2.6 | Linter and formatter (replaces ESLint + Prettier) |

## Essential commands

```bash
bun install          # Install dependencies
bun run build        # Build all packages
bun test             # Run all tests
bun run lint         # Lint all packages
bun run typecheck    # Type-check all packages and the tests
bun run test:e2e     # Integration tests (Playwright, headless Chromium)
```

## Critical constraints

1. **Zero runtime dependencies** in the core package. No exceptions.
2. **Event-driven core (ADR-0006):** at most one timer, set for the next event. Credit real elapsed time. Plain browser APIs only.
3. **No polyfills.** ES2022 syntax, and browsers from about the last two years (ADR-0005).
4. **Named exports only.** No default exports, except in a file that a tool loads by its default export, such as a Playwright config or reporter.
5. **Private fields:** use `#` syntax, not the `private` keyword.
6. **Passive event listeners:** all scroll/touch listeners must use `{ passive: true }`.
7. **Layout reads** happen only in the batched geometry measurement and the covered-text check (`docs/algorithm.md`).
8. **Both budgets are requirements (ADR-0015):** when the CPU budget or the size budget fails, stop and raise it with the maintainer, with the figures. Do not optimise on the side, and leave every limit and ceiling as it is.

## Gotchas

- `bun build` does NOT generate `.d.ts` files. Use `tsc --emitDeclarationOnly` for type declarations if needed for npm publishing.
- The IIFE global namespace is `window.KntntEngagementMetrics`, recognised by its `Symbol.for('kntnt-engagement-metrics')` brand. Add-on IIFE files listen for the core's DOM events instead of using the namespace.
- jsdom has no layout. Test anything that depends on positions in Playwright (`docs/testing-strategy.md`).
- An e2e fixture whose tests depend on where lines break must use a font with the same metrics on macOS and on CI's Linux. Times New Roman has them, because Linux puts Liberation Serif in its place, as `clipped.html` does. Georgia, the other fixtures' first font, is missing on Linux.
- A new git worktree has no `node_modules`: run `bun install` in it before anything else. Until then, the Git hooks stop every commit and push. Playwright's browsers live in the user cache and are shared by every checkout. If the one this Playwright version needs is missing, run `bunx --bun --no-install playwright install chromium`. Without `--bun` it runs under Node, and under Node 26 the unpacking hangs without an error.
- Every test server takes its port from `E2E_PORT`, which `tests/e2e/playwright.config.ts` derives from the checkout's path, so that parallel worktrees never share a server. Any new Playwright config, such as the budget's, must do the same instead of using a fixed port.
- A push to `main` lands before CI has run, though a ruleset requires CI's checks: agents push with the maintainer's account, whose role may bypass it, and GitHub says so in the push's output. That is expected. Any other account or app is refused (`docs/ci-and-hooks.md`, *Branch protection*).
- A release's `publish` job waits until the maintainer approves it under **Review deployments** on the run's page, so a release is not on npm until then. Only the maintainer's account can push a tag `v*`.
- `tests/e2e/attack-huge.spec.ts` times the core against the page, so it runs in a Playwright project of its own, after every other e2e test and one test at a time (#61). To run it alone, add `--no-deps`: otherwise Playwright runs every other e2e test first.

## Conventions

- **Files:** `kebab-case.ts`. **Tests:** co-located as `kebab-case.test.ts`.
- **Classes/interfaces/types:** `PascalCase`. **Functions/variables:** `camelCase`.
- **Landing:** work lands on `main` and is pushed, without pull requests. A run that builds several tickets on an integration branch ends by fast-forwarding `main` to it, pushing, and then closing the tickets.
- **Branches:** `feat/`, `fix/`, `docs/`, `refactor/` prefixes, for work that is not done directly on `main`.
- **Commits:** imperative mood, max 72 characters subject line.
- **Testing:** test-first with `bun test` (Jest-compatible API).
