/**
 * The size budget (ADR-0015): the core's script-tag file,
 * packages/core/dist/kntnt-engagement-metrics.min.js, gzipped, is at most
 * 6656 bytes, with 3072 bytes as the goal. Build first (`bun run
 * budget:size` does).
 *
 * Until the core's code has been simplified (#44), the budget is a goal:
 * when it fails, finish the change and report the figures on #44. Do not
 * optimise on the side, and do not raise the limit.
 */
const limit = 6656
const goal = 3072
const path = 'packages/core/dist/kntnt-engagement-metrics.min.js'

const file = Bun.file(path)
if (!(await file.exists())) {
  console.error(`${path} is missing. Build the core first.`)
  process.exit(1)
}

const code = await file.bytes()
const gzipped = Bun.gzipSync(code, { level: 9 }).byteLength
console.log(
  `Core: ${code.byteLength} bytes minified, ${gzipped} bytes gzipped (limit ${limit}, goal ${goal}).`,
)
if (gzipped > limit) {
  console.error(
    'The size budget is exceeded. It is a goal until #44: finish the change, and report the figures on #44 (ADR-0015).',
  )
  process.exit(1)
}

// A module, so that TypeScript accepts the top-level await.
export {}
