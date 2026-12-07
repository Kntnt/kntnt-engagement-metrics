# Coding conventions

> **Status:** updated for 2.0.0. Terms are defined in `GLOSSARY.md`.

## Language and compilation

- All source code is TypeScript (strict mode).
- Target: ES2022 syntax. Browser APIs may be newer, within the baseline of about two years (ADR-0005). Detect an API before use where the baseline does not guarantee it, as with `scrollend`.
- No runtime dependencies in the core package. Zero. None.
- Add-on packages may only depend on the core via `peerDependencies`.

## Style

Biome enforces most style rules automatically. These are the project-specific conventions beyond what Biome handles:

### Naming

- Files: `kebab-case.ts` (e.g., `measurer.ts`, `api-contracts.ts`).
- Classes: `PascalCase` (e.g., `Measurer`, `Timer`).
- Interfaces and types: `PascalCase` (e.g., `EngagementMetrics`, `MeasurerConfig`).
- Functions and variables: `camelCase` (e.g., `createMeasurer`, `readingRatio`).
- Infinity and NaN: write the globals `Infinity` and `NaN`, not `Number.POSITIVE_INFINITY` and `Number.NaN`. The minifier writes `Infinity` as `1/0`, but keeps `Number.POSITIVE_INFINITY` as it is.
- Constants: `camelCase` for exported constants (not SCREAMING_SNAKE_CASE), unless the value is truly a compile-time constant like `DEFAULT_READING_SPEED`.
- Private fields: use the `#` private syntax (not the `private` keyword).

### Exports

- Each package has a single `index.ts` that re-exports the public API.
- Use named exports only. No default exports, except in a file that a tool loads by its default export: a Playwright config (`playwright.config.ts`) or reporter (`tests/budget/cpu-reporter.ts`).
- Every public export must have a JSDoc comment.

### Types

- Prefer `interface` over `type` for object shapes.
- Use `readonly` for properties that must not be reassigned after construction.
- Avoid `any`. Use `unknown` when the type is genuinely not known.
- Use `satisfies` operator where appropriate to verify types without widening.

### Functions

- Prefer pure functions where possible.
- Functions should do one thing and be short (< 30 lines as a guideline).
- Use early returns to reduce nesting.
- Parameters: prefer a config/options object over long parameter lists (> 3 params).

### DOM interaction

- NEVER use jQuery or any DOM abstraction library.
- No loop, no `requestAnimationFrame` and at most one timer in the core. Compute when the next event happens and set the timer for it (ADR-0006, `docs/algorithm.md`).
- Credit the real elapsed time from `performance.now()`, never a fixed amount per call.
- Read layout only in the batched geometry measurement and in the covered-text check. Scroll handlers, timers and `getMetrics()` do arithmetic on cached values.
- Register every listener through the measurer's single `AbortController`, with `{ passive: true }` where the option applies.
- Never write to the host page's elements or styles, and never use `innerHTML`.
- Wrap every `querySelectorAll`, `closest` and `matches` with a user-supplied selector in `try`/`catch`.

### Error handling

- Do not throw exceptions for expected conditions (e.g., no content elements found).
- Use early returns and default values instead.
- Log warnings to `console.warn()` for recoverable issues (e.g., no content elements found).

## Testing

- Test framework: `bun test` (built-in, Jest-compatible API).
- Test files: co-located with source files as `*.test.ts` (e.g., `timer.test.ts`).
- Test naming: use `describe` / `it` blocks with descriptive names.
- Write the test first.
- Unit-test the pure modules; use jsdom only for wiring without layout; test anything that depends on positions in Playwright (`docs/testing-strategy.md`).

## Git conventions

- Branch naming: `feat/description`, `fix/description`, `docs/description`, `refactor/description`.
- Commit messages: imperative mood, max 72 characters for the subject line (e.g., "Add scroll cooldown logic to measurer").
- One logical change per commit.

## Documentation

- Every public function, class, interface, and type must have a JSDoc comment.
- JSDoc comments should describe *why*, not *what* (the code shows the what).
- Inside functions, comment every rule whose reason is not obvious, as the 2018 code does: the scroll thresholds, the zone's edges, why a check runs when it does.
- Use `@param` and `@returns` tags for functions.
- Use `@example` for non-obvious usage.
