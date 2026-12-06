import { defineConfig } from '@playwright/test'
import { testPort } from '../port.js'

const port = testPort()

// The CPU budget (ADR-0015). It shares the e2e test server, fixtures and
// port, and runs in Chromium's headless shell, in real time. Pick scenarios
// with --grep on their names, as CI does to spread them over machines:
// --grep "(load|idle)$".
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  // One browser at a time: two measured side by side would slow each other.
  workers: 1,
  fullyParallel: false,
  // A scenario runs several times with and without the library, and once
  // more to count. The longest, the app shell, takes about 5 minutes.
  timeout: 10 * 60_000,
  reporter: [['list'], ['./cpu-reporter.ts']],
  use: {
    baseURL: `http://localhost:${port}`,
    headless: true,
    viewport: { width: 1024, height: 768 },
  },
  webServer: {
    command: 'bun run tests/e2e/server.ts',
    port,
    env: { E2E_PORT: String(port) },
    cwd: process.cwd(),
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
})
