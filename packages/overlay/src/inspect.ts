import type { Measurer, Report } from '@kntnt/engagement-metrics'
import { hud, hudStyle } from './hud.js'
import { layer, layerStyle } from './layer.js'
import { guard } from './warn.js'

/** A mode that keeps itself up to date, but only while the overlay is open. */
export interface Live {
  /** The nodes to put in the overlay's shadow root. */
  readonly nodes: Node[]
  /** Shows the measurement as it is now, and keeps it up to date. */
  open(): void
  /** Stops the updates. */
  close(): void
  /** Stops for good. */
  destroy(): void
}

/** Inspect mode's styles. */
export const inspectStyle = layerStyle + hudStyle

/** Milliseconds between updates while the overlay is open (`docs/architecture.md`, *Overlay*). */
const updateInterval = 250

/** How many reports the HUD lists. */
const latestReports = 5

/**
 * Inspect mode: shows a developer what the measurer sees, drawn from
 * `inspect()`: a layer over the page and a HUD.
 *
 * @param measurer - The measurer to show.
 * @returns The mode, which the overlay opens and closes.
 */
export function inspector(measurer: Measurer): Live {
  const picture = layer()
  const panel = hud(measurer, () => refresh())
  // The latest reports, newest first. They are received while the overlay
  // is closed too, so that it shows them when it opens again.
  const latest: Report[] = []
  const unsubscribe = measurer.subscribe((report) => {
    latest.unshift(report)
    latest.length = Math.min(latest.length, latestReports)
  })
  // Guarded, as the timer calls it, so that no error reaches the page.
  const refresh = guard(() => {
    const inspection = measurer.inspect()
    picture.draw(inspection)
    panel.draw(inspection, latest)
  })
  let timer: ReturnType<typeof setInterval> | undefined
  const close = () => {
    clearInterval(timer)
    timer = undefined
  }
  return {
    nodes: [picture.node, panel.node],
    open() {
      close()
      refresh()
      // A loop of its own, outside the core's budget, and only while open:
      // inspect() settles the clock and the layer reads layout, so a
      // closed overlay costs nothing.
      timer = setInterval(refresh, updateInterval)
    },
    close,
    destroy() {
      close()
      unsubscribe()
    },
  }
}
