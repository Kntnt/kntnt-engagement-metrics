/**
 * The size budget (ADR-0015): the core, minified and gzipped, is at most
 * 4096 bytes, with 3072 bytes as the goal.
 *
 * Until #25 provides the script-tag file, this measures the minified ESM
 * bundle, built here in memory. #25 switches it to
 * packages/core/dist/kntnt-engagement-metrics.min.js.
 *
 * The budget is an alarm, not a target: when it fails, stop and report the
 * figures to the maintainer. Do not optimise, and do not raise the limit.
 */
const limit = 4096
const goal = 3072

const result = await Bun.build({
  entrypoints: ['packages/core/src/index.ts'],
  minify: true,
  target: 'browser',
  format: 'esm',
})
const output = result.outputs[0]
if (!result.success || !output) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

const code = new Uint8Array(await output.arrayBuffer())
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
