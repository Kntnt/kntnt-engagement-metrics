/**
 * Logs a recoverable problem. The add-on never throws into the host page,
 * so this is how it tells a developer that something was ignored.
 *
 * @param message - What happened, after the library's name.
 */
export function warn(message: string): void {
  console.warn(`Kntnt Engagement Metrics Matomo add-on: ${message}`)
}
