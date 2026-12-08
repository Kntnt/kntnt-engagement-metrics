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
      testIgnore: 'attack-huge.spec.ts',
    },
    // attack-huge times how the core's work grows with the page, as a ratio
    // of two timings (#61). Run beside the other tests, the larger page
    // slowed more than the smaller under the load, and the ratio of its
    // re-measurement reached 8.06 against a bound of 8, though the core
    // scales at about 4 alone. Its tests therefore run last, one at a time.
    {
      name: 'timing',
      use: { browserName: 'chromium' },
      testMatch: 'attack-huge.spec.ts',
      dependencies: ['chromium'],
      workers: 1,
    },
  ],
})
