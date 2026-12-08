import type { Report } from '@kntnt/engagement-metrics'
import { fromDocument } from './dom.js'
import type { Matomo } from './tool.js'
import { warn } from './warn.js'

/**
 * A Matomo event as pushed to `_paq`: category, action, name and, for a
 * summary only, a value.
 */
export type Command =
  | readonly ['trackEvent', 'Reading', string, string]
  | readonly ['trackEvent', 'Reading', string, string, number]

/**
 * The Matomo event for a report (ADR-0010). A milestone's action is a short
 * word for the metric, then the value, then the unit, so that one regular
 * expression parses every one and a truncated label still shows the value.
 * The event name is the page's title, which breaks the reports down by
 * article. A summary carries the seconds it adds as the event value, so
 * Matomo's sum of the values is the total reading time.
 *
 * @param report - A report from the core.
 * @param title - The page's title when the report was emitted.
 * @returns The arguments of `_paq.push()`.
 */
export function command(report: Report, title: string): Command {
  if (report.type === 'summary') {
    return ['trackEvent', 'Reading', 'read time', title, report.addedReadingTime]
  }
  const word = report.metric === 'scrollDepth' ? 'scroll' : 'read'
  const unit = report.metric === 'readingTime' ? 's' : '%'
  return ['trackEvent', 'Reading', `${word} ${report.value}${unit}`, title]
}

/** Sends reports to Matomo, holding them until Matomo is ready. */
export interface Sender {
  /** Sends a report, after any that wait, or holds it until Matomo is ready. */
  send(report: Report): void
  /** Sends the reports that wait, each only if Matomo is ready when it is sent. */
  flush(): void
  /**
   * The page view ends: sends the reports that wait, or, if Matomo is not
   * ready, drops them and warns, once.
   */
  end(): void
}

/**
 * Creates a sender for one registration of the add-on (ADR-0011).
 *
 * @param matomo - The page's Matomo, which may not be ready yet.
 * @returns The sender, with nothing waiting.
 */
export function createSender(matomo: Matomo): Sender {
  let waiting: Command[] = []
  let warned = false
  const flush = () => {
    // Matomo is asked before each push, not once for all that wait: a push
    // runs the tracker's code, which may leave Matomo not ready, and the
    // rest then wait as the first did. Each command leaves the queue before
    // it is pushed, so that nothing is sent twice even if a push leads back
    // here. A flush pushes at most as many as waited when it began: a push
    // that sends a report back, and leaves Matomo ready again, would
    // otherwise push for ever, and the report it sent back waits for the
    // next flush.
    for (let left = waiting.length; left && waiting.length && matomo.ready(); left--) {
      matomo.push(waiting.shift() as Command)
    }
  }
  return {
    send(report) {
      // The title is the page's when the report came. A single-page app
      // may have changed it by the time Matomo is ready. It is read through
      // the prototype, for a form or an image named title takes its place.
      waiting.push(command(report, fromDocument('title')))
      flush()
    },
    flush,
    end() {
      flush()
      if (!waiting.length) return
      const dropped = waiting.length
      waiting = []
      // A page that never loads Matomo, because it is blocked or missing,
      // would otherwise warn on every hide.
      if (warned) return
      warned = true
      warn(`Matomo was not ready when the page view ended, so ${dropped} events were not sent`)
    },
  }
}
