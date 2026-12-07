/**
 * Logs a recoverable problem. The add-on never throws into the host page,
 * so this is how it tells a developer that something was ignored.
 *
 * @param message - What happened, after the library's name.
 * @param details - Values to show as they are, such as a caught error.
 *   They go to the console as arguments of their own rather than into the
 *   message: a Symbol or an object without toString() cannot be put in a
 *   string, and the attempt would throw from the catch block that warns.
 */
export function warn(message: string, ...details: unknown[]): void {
  console.warn(`Kntnt Engagement Metrics Matomo add-on: ${message}`, ...details)
}
