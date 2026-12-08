/**
 * Logs a recoverable problem. The core never throws into the host page, so
 * this is how it tells a developer that something was ignored.
 *
 * @param message - What happened, after the library's name.
 * @param details - Values to show as they are, such as a caught error.
 *   They go to the console as arguments of their own rather than into the
 *   message: a Symbol or an object without toString() cannot be put in a
 *   string, and the attempt would throw from the catch block that warns.
 */
export function warn(message: string, ...details: unknown[]): void {
  console.warn(`Kntnt Engagement Metrics: ${message}`, ...details)
}

/** Whether guard() has warned of an unexpected error. */
let caught = false

/**
 * Wraps a function that the browser or the page calls into the core: start,
 * an event handler, the timer or an observer. An error that the core did not
 * foresee, such as one from a browser function that fails, then never
 * reaches the page. It is warned of once, because the same fault would
 * otherwise warn on every scroll. The tests fail on that warning, so that
 * the guard hides no fault of the core's own.
 *
 * @param run - The function.
 * @returns The function, which returns nothing if it fails.
 */
export const guard =
  <A extends unknown[]>(run: (...args: A) => void) =>
  (...args: A): void => {
    try {
      run(...args)
    } catch (error) {
      if (!caught) warn('unexpected error:', error)
      caught = true
    }
  }

/**
 * Whether guard() has caught an error since this was last asked, for the
 * unit tests, which fail when it has. Asking lets guard() warn again. The
 * script-tag file does not import it, so it adds nothing to the file.
 *
 * @returns True if guard() has caught an error.
 */
export function takeCaught(): boolean {
  const was = caught
  caught = false
  return was
}
