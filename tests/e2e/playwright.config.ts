import { defineConfig } from '@playwright/test'

// Each checkout gets a port of its own, derived from its path, so that e2e
// runs in parallel git worktrees never share a server. With one fixed port,
// Playwright reuses whatever server is already listening there and silently
// tests another checkout's files. E2E_PORT overrides the derived port.
const derivedPort =
  3000 +
  ([...process.cwd()].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 1000)
const port = Number(process.env.E2E_PORT) || derivedPort

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${port}`,
    headless: true,
    viewport: { width: 800, height: 300 },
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
