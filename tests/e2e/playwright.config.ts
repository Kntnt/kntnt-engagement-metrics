import { defineConfig } from '@playwright/test'
import { testPort } from '../port.js'

const port = testPort()

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 60_000,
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
