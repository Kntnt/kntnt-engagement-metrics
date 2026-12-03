/**
 * The test server for the e2e tests and the CPU budget. It serves each file
 * by name from the first of these directories that has it, so
 * `/article.html` is a fixture and `/kntnt-engagement-metrics.min.js` is the
 * core's script-tag file.
 *
 * A fixture is configured as a site would configure it: every query
 * parameter whose name begins with `data-` becomes an attribute of the
 * core's script tag, so `/article.html?data-reading-speed=600` loads the
 * page with `<script src="/kntnt-engagement-metrics.min.js"
 * data-reading-speed="600" defer>`.
 */
const directories = [
  'tests/e2e/fixtures',
  'packages/core/dist',
  'packages/matomo/dist',
  'packages/gtag/dist',
  'packages/overlay/dist',
]

/** The start of the core's script tag in every fixture. */
const coreTag = '<script src="/kntnt-engagement-metrics.min.js"'

/** A fixture with the query's data- parameters added to the core's script tag. */
async function configured(file: Blob, query: URLSearchParams): Promise<Response> {
  const attributes = [...query]
    .filter(([name]) => /^data-[a-z0-9-]+$/.test(name))
    .map(
      ([name, value]) => ` ${name}="${value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`,
    )
  const html = (await file.text()).replace(coreTag, coreTag + attributes.join(''))
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

// The port comes from the Playwright config, which gives each checkout its own.
Bun.serve({
  port: Number(process.env.E2E_PORT) || 3000,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url)
    if (!pathname.includes('..')) {
      for (const directory of directories) {
        const file = Bun.file(`${directory}${pathname}`)
        if (!(await file.exists())) continue
        return pathname.endsWith('.html') ? configured(file, searchParams) : new Response(file)
      }
    }
    return new Response('Not found', { status: 404 })
  },
})
