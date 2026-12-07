import { callDocument } from './dom.js'
import { guard } from './warn.js'

/**
 * The events that show the visitor using the page, besides `scroll`, which
 * the measurer listens for anyway.
 */
const activity = ['wheel', 'pointermove', 'pointerdown', 'keydown', 'touchstart', 'selectionchange']

/** Whether the visitor is present, apart from the page's visibility. */
export interface Presence {
  /** The window has focus, or the visitor has used the page since it lost focus. */
  readonly present: boolean
  /** Tells that the visitor used the page, as a scroll does. */
  use(): void
}

/**
 * Follows the window's focus and, while it has none, the visitor's use of
 * the page (ADR-0002). Many people keep an article in a window beside their
 * work, and on a Mac a window can be scrolled without getting focus, so
 * using the page makes the visitor present without focus.
 *
 * There is no idle timeout: a visitor who sits still is not absent, and the
 * reading zone's cap is what stops the clock.
 *
 * @param signal - Removes every listener when the page view ends.
 * @param changed - Called when the visitor leaves or comes back.
 * @returns The presence, which follows the visitor from now on.
 */
export function watchPresence(signal: AbortSignal, changed: () => void): Presence {
  // once: false is said, not left out: the browser reads a member that is
  // left out from Object.prototype, where a once: true would remove each
  // listener after its first event.
  const options = { passive: true, once: false, signal }
  // The listeners are guarded, so that no error reaches the page from them.
  const presence = {
    present: true,
    use: guard(() => {
      if (presence.present) return
      presence.present = true
      // While the visitor is present, activity changes nothing, so the
      // listeners go until the window loses focus again.
      for (const type of activity) callDocument('removeEventListener', type, presence.use)
      changed()
    }),
  }
  const leave = () => {
    presence.present = false
    for (const type of activity) callDocument('addEventListener', type, presence.use, options)
  }
  window.addEventListener(
    'blur',
    guard(() => {
      leave()
      changed()
    }),
    options,
  )
  window.addEventListener('focus', presence.use, options)
  // A window without focus from the start, such as one opened behind
  // another, waits for the visitor in the same way.
  if (!callDocument('hasFocus')) leave()
  return presence
}
