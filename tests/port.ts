/**
 * The port of this checkout's test server, for every Playwright config.
 *
 * Each checkout gets a port of its own, derived from its path, so that runs
 * in parallel git worktrees never share a server. With one fixed port,
 * Playwright reuses whatever server is already listening there and silently
 * tests another checkout's files. E2E_PORT overrides the derived port.
 */
export function testPort(): number {
  const derived =
    3000 +
    ([...process.cwd()].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 1000)
  return Number(process.env.E2E_PORT) || derived
}
