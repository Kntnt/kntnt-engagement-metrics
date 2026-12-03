# 2.0.0 is a rewrite from scratch

2.0.0 is new code written from scratch. It takes the best of the hand-written 2018 version (`legacy/2018/`) and the 2026 version (1.x). The 2018 model is the specification. The 2026 repository is the tooling: TypeScript in strict mode, Bun, Biome, lefthook, Playwright, GitHub Actions, and four packages under the `@kntnt` npm scope.

The 2026 code's defects are mostly of the kind that look plausible but were never exercised: documentation that is untrue, options that are declared but never implemented, and bundles that were never tested together. It also dropped several good decisions from 2018. The full review is in issue #2 and its decision comment.
