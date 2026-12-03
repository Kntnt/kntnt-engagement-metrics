/**
 * The size budget (ADR-0015): the core's script-tag file,
 * packages/core/dist/kntnt-engagement-metrics.min.js, gzipped, is at most
 * 5120 bytes, with 3072 bytes as the goal. Build first (`bun run
 * budget:size` does).
 *
 * The budget is an alarm, not a target: when it fails, stop and report the
 * figures to the maintainer. Do not optimise, and do not raise the limit.
 */
const limit = 5120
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
  console.error('The size budget is exceeded. Stop and report the figures (ADR-0015).')
  process.exit(1)
}

// A module, so that TypeScript accepts the top-level await.
export {}
