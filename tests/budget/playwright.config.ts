import { defineConfig } from '@playwright/test'
import { testPort } from '../port.js'

const port = testPort()

// The CPU budget (ADR-0015). It shares the e2e test server, fixtures and
// port, and runs in Chromium's headless shell, in real time.
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  // Two idle periods of 30 s each, plus loading.
  timeout: 120_000,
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
