import type { Measurer } from '@kntnt/engagement-metrics'
import { check, checkStyle } from './check.js'
import { adopt, callDocument, fromDocument } from './dom.js'
import { inspector, inspectStyle, type Live } from './inspect.js'
import { guard, warn } from './warn.js'

/** How the overlay is shown. */
export interface OverlayOptions {
  /**
   * `inspect` shows the measurement on the page; `check` shows only a start
   * and stop button, for the rough check (ADR-0014). Default: `inspect`.
   */
  mode?: 'inspect' | 'check'
  /** `KeyboardEvent.code` of the key that toggles the overlay with Ctrl+Shift. Default: `KeyD`. */
  hotkey?: string
}

/** A registered overlay. */
export interface Overlay {
  /** Removes the overlay and its listeners from the page. */
  destroy(): void
}

/**
 * The overlay's own element. A name with a hyphen is a custom element name,
 * which may host a shadow root and which no page stylesheet is likely to
 * target, unlike a `div`.
 */
const tag = 'kntnt-engagement-metrics-overlay'

/** Styles that both modes share. */
const style = `
:host {
  /* Nothing the page sets on its body, such as fonts or colours, reaches in. */
  all: initial;
  /*
   * Out of the page's flow, so that the element takes no room, not even a
   * gap in a flex or grid body. What it shows is placed on its own.
   */
  position: absolute;
  top: 0;
  left: 0;
  color: #1a1a1a;
  font: 13px/1.4 system-ui, sans-serif;
}
:host([hidden]), [hidden] {
  display: none !important;
}
button {
  font: inherit;
  color: inherit;
  background: #fff;
  border: 1px solid #8a8a8a;
  border-radius: 4px;
  padding: 3px 10px;
  cursor: pointer;
}
`

/**
 * An object's own value for `key`, never one it inherits. The options and a
 * script tag's dataset inherit from Object.prototype, where a script could
 * have put a mode or a hotkey. A browser without Object.hasOwn, which the
 * core never measures in, gets nothing and raises nothing (ADR-0005).
 *
 * @param object - The options or the dataset.
 * @param key - The name to read.
 * @returns The value, or undefined if the object has none of its own.
 */
export const own = <T extends object, K extends keyof T>(object: T, key: K): T[K] | undefined =>
  Object.hasOwn?.(object, key) ? object[key] : undefined

/**
 * The options of the overlay's listeners, which `signal` removes. They have
 * no prototype, because the browser reads a member that is left out from
 * Object.prototype, where a once: true would remove a listener after its
 * first event.
 *
 * @param signal - Removes the listeners.
 * @returns The options to listen with.
 */
export const listening = (signal: AbortSignal) =>
  ({ __proto__: null, signal }) as AddEventListenerOptions

/**
 * Shows the measurement of `measurer` on the page. A developer tool: never
 * load it in production.
 *
 * @param measurer - The measurer to show.
 * @param options - The mode and the hotkey.
 * @returns The overlay, to destroy it.
 *
 * @example
 * const measurer = createMeasurer()
 * registerOverlay(measurer, { mode: 'check' })
 * measurer.start()
 */
export function registerOverlay(measurer: Measurer, options: OverlayOptions = {}): Overlay {
  const mode = modeOf(own(options, 'mode'))
  const hotkey = own(options, 'hotkey') || 'KeyD'
  const controller = new AbortController()
  const host = callDocument('createElement', tag)
  // Closed, so that the page's scripts cannot reach into the overlay, and
  // the page's styles cannot change it. The options have no prototype: the
  // browser reads a member that is left out from Object.prototype, where a
  // serializable or clonable true would show the closed root outside it.
  const root = host.attachShadow({ __proto__: null, mode: 'closed' } as ShadowRootInit)
  let live: Live | undefined
  if (mode === 'check') {
    adopt(root, style + checkStyle)
    root.append(check(measurer))
  } else {
    live = inspector(measurer)
    adopt(root, style + inspectStyle)
    root.append(...live.nodes)
  }
  // Hiding keeps the overlay's state, so a running check goes on.
  callDocument(
    'addEventListener',
    'keydown',
    guard((event: Event) => {
      const { ctrlKey, shiftKey, code } = event as KeyboardEvent
      if (!(ctrlKey && shiftKey && code === hotkey)) return
      // The browser may have its own use for the combination.
      event.preventDefault()
      host.hidden = !host.hidden
      if (host.hidden) live?.close()
      else live?.open()
    }),
    listening(controller.signal),
  )
  ;(fromDocument('body') ?? fromDocument('documentElement')).append(host)
  // Opened once in the page, where the layer can find its place.
  live?.open()
  return {
    destroy() {
      controller.abort()
      live?.destroy()
      host.remove()
    },
  }
}

/**
 * The mode to show. It often comes from a `data-mode` attribute, so a value
 * that is not a mode warns and gets the default instead of throwing. The
 * warning does not quote the value, which could otherwise print lines of
 * its own in the console, under the library's name.
 */
function modeOf(mode: string | undefined): 'inspect' | 'check' {
  if (mode === undefined || mode === 'inspect' || mode === 'check') return mode ?? 'inspect'
  warn('unknown mode; using "inspect"')
  return 'inspect'
}
