import type { Command } from './send.js'
import { warn } from './warn.js'

/** What the add-on reads from `window`: Matomo's own globals, and nothing else. */
interface Page {
  /**
   * The command queue of Matomo's snippet, which Matomo replaces with an
   * object once loaded. It is there whenever Matomo is ready; if a setup
   * lacks it, the TypeError is caught and warned about like any failure.
   */
  readonly _paq: { push(...commands: Command[]): unknown }
  /** Matomo's global, set by matomo.js or a Tag Manager container. */
  readonly Matomo?: {
    readonly initialized?: unknown
    getAsyncTrackers?(): ArrayLike<unknown>
  }
}

/** The Matomo on the page, as the add-on uses it. */
export interface Matomo {
  /** True once Matomo has loaded and applied its settings. */
  ready(): boolean
  /** Pushes a command to `_paq`. Never throws. */
  push(command: Command): void
}

/**
 * Finds the Matomo on the page (ADR-0011). It is looked up on every call,
 * because Matomo loads after the add-on on most pages, and never loads
 * where the visitor has blocked it.
 *
 * @returns The page's Matomo, which may not be there yet.
 */
export function findMatomo(): Matomo {
  const page = window as unknown as Page
  let failed = false
  return {
    ready() {
      // Commands pushed earlier would run before a Tag Manager container
      // has applied its settings, consent among them. Matomo sets
      // `initialized` last, after it has run the snippet's commands and
      // created the trackers they configure. Under Tag Manager, an async
      // tracker exists only when the container's "Register As Default
      // Tracker" setting is on, and only then does `_paq` reach it.
      // getAsyncTracker() and getTracker() would create a tracker, so the
      // list is read instead. `=== true` also rejects an element with
      // id="Matomo", which a page can put in its place (DOM clobbering).
      try {
        return (
          page.Matomo?.initialized === true && (page.Matomo.getAsyncTrackers?.().length ?? 0) > 0
        )
      } catch {
        return false
      }
    },
    push(command) {
      try {
        page._paq.push(command)
      } catch (error) {
        // The same tracker fails the same way every time.
        if (failed) return
        failed = true
        // Logged as it is: quoting something that is not a string, such as
        // a Symbol, would throw here, and lose the rest of a batch that
        // waited for Matomo.
        warn('Matomo failed to take an event:', error)
      }
    },
  }
}
