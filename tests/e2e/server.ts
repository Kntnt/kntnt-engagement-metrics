/**
 * The test server for the e2e tests and the CPU budget. It serves each file
 * by name from the first of these directories that has it, so
 * `/article.html` is a fixture and `/index.js` is the core's ESM build.
 */
const directories = [
  'tests/e2e/fixtures',
  'packages/core/dist',
  'packages/matomo/dist',
  'packages/gtag/dist',
  'packages/overlay/dist',
]

// The port comes from the Playwright config, which gives each checkout its own.
Bun.serve({
  port: Number(process.env.E2E_PORT) || 3000,
  async fetch(request) {
    const pathname = new URL(request.url).pathname
    if (!pathname.includes('..')) {
      for (const directory of directories) {
        const file = Bun.file(`${directory}${pathname}`)
        if (await file.exists()) return new Response(file)
      }
    }
    return new Response('Not found', { status: 404 })
  },
})
