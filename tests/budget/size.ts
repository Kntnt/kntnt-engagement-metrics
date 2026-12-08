/**
 * The size budget (ADR-0015): the core's script-tag file,
 * packages/core/dist/kntnt-engagement-metrics.min.js, gzipped, is at most
 * 8192 bytes. Build first (`bun run budget:size` does).
 *
 * The budget is a requirement: when it fails, stop and raise it with the
 * maintainer, with the figures. Do not optimise on the side, and do not
 * raise the limit.
 */
const limit = 8192
const path = 'packages/core/dist/kntnt-engagement-metrics.min.js'

const file = Bun.file(path)
if (!(await file.exists())) {
  console.error(`${path} is missing. Build the core first.`)
  process.exit(1)
}

const code = await file.bytes()
const gzipped = Bun.gzipSync(code, { level: 9 }).byteLength
console.log(`Core: ${code.byteLength} bytes minified, ${gzipped} bytes gzipped (limit ${limit}).`)
if (gzipped > limit) {
  console.error(
    'The size budget is exceeded. It is a requirement: raise it with the maintainer, with the figures (ADR-0015).',
  )
  process.exit(1)
}

// A module, so that TypeScript accepts the top-level await.
export {}
