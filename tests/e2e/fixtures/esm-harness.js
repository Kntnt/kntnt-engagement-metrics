// Starts the core on a fixture page from its ESM build, until #25 provides the
// script-tag file. It exposes the measurer where the script-tag file will, so
// the tests read it the same way before and after: window.KntntEngagementMetrics.
//
// A test can pass settings as JSON in the page's query string:
// /article.html?config={"readingSpeed":600}
import { createMeasurer } from '/index.js'

const config = JSON.parse(new URLSearchParams(location.search).get('config') ?? '{}')
const measurer = createMeasurer(config)
window.KntntEngagementMetrics = { createMeasurer, measurer }
measurer.start()
