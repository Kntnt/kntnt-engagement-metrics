/**
 * Logs a recoverable problem. The overlay never throws into the host page,
 * so this is how it tells a developer that something was ignored.
 */
export function warn(message: string): void {
  console.warn(`Kntnt Engagement Metrics overlay: ${message}`)
}
