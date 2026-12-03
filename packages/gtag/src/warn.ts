/**
 * Logs a recoverable problem. The add-on never throws into the host page,
 * so this is how it tells a developer that something was not sent.
 *
 * @param message - What happened, after the library's name.
 */
export function warn(message: string): void {
  console.warn(`Kntnt Engagement Metrics GA4 add-on: ${message}`)
}
