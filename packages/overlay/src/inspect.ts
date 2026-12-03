import type { Config, Inspection, Measurer, Report } from '@kntnt/engagement-metrics'
import { element } from './dom.js'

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
export const inspectStyle = `
.hud {
  position: fixed;
  top: 12px;
  right: 12px;
  z-index: 2147483647;
  width: 240px;
  background: #fff;
  border: 1px solid #8a8a8a;
  border-radius: 4px;
  box-shadow: 0 2px 8px rgb(0 0 0 / 20%);
  padding: 8px 10px;
}
dl {
  display: grid;
  grid-template-columns: auto auto;
  gap: 2px 16px;
  margin: 0;
}
dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
`

/**
 * Inspect mode: shows a developer what the measurer sees, drawn from
 * `inspect()`.
 *
 * @param measurer - The measurer to show.
 * @returns The mode, which the overlay opens and closes.
 */
export function inspector(measurer: Measurer): Live {
  const rows = element('dl')
  const list = element('ol')
  const sliders = settings.map((setting) => slider(setting, measurer, () => refresh()))
  const hud = element(
    'div',
    { className: 'hud' },
    rows,
    ...sliders.map(({ label }) => label),
    element('h2', {}, 'Latest reports'),
    list,
  )
  // The latest reports, newest first. They are received while the overlay
  // is closed too, so that it shows them when it opens again.
  const latest: Report[] = []
  const unsubscribe = measurer.subscribe((report) => {
    latest.unshift(report)
    latest.length = Math.min(latest.length, latestReports)
  })
  let timer: ReturnType<typeof setInterval> | undefined
  // The settings the sliders show. configure() replaces them, from a
  // slider or from elsewhere, such as the console.
  let shown: Config | undefined
  const refresh = () => {
    const inspection = measurer.inspect()
    rows.replaceChildren(...describe(inspection))
    list.replaceChildren(...latest.map((report) => element('li', {}, name(report))))
    if (inspection.config === shown) return
    shown = inspection.config
    for (const { show } of sliders) show(inspection.config)
  }
  const close = () => {
    clearInterval(timer)
    timer = undefined
  }
  return {
    nodes: [hud],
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

/** Milliseconds between updates while the overlay is open. */
const updateInterval = 250

/** How many reports the HUD lists. */
const latestReports = 5

/** Names and units of the metrics, as the HUD shows them. */
const labels = {
  readingTime: ['Reading time', 's'],
  readingRatio: ['Reading ratio', '%'],
  scrollDepth: ['Scroll depth', '%'],
} as const

/** A share as a whole percentage. */
const percent = (value: number) => `${Math.round(value * 100)} %`

/** A setting that a slider changes. */
interface Setting {
  readonly key: 'readingSpeed' | 'readingZone' | 'scrollSpeed'
  readonly name: string
  readonly min: number
  readonly max: number
  readonly step: number
  /** The value as the HUD shows it. */
  readonly format: (value: number) => string
}

/**
 * The settings a developer most often tries out (`docs/api-contracts.md`,
 * *Overlay*). The ranges hold the defaults with room on both sides; a
 * value outside them can still be set with configure().
 */
const settings: readonly Setting[] = [
  {
    key: 'readingSpeed',
    name: 'Reading speed',
    min: 200,
    max: 3000,
    step: 50,
    format: (value) => `${value} letters/min`,
  },
  { key: 'readingZone', name: 'Reading zone', min: 0.1, max: 1, step: 0.01, format: percent },
  {
    key: 'scrollSpeed',
    name: 'Scroll speed',
    min: 10,
    max: 1000,
    step: 10,
    format: (value) => `${value} px/s`,
  },
]

/** A slider in the HUD, and how to show the settings on it. */
interface Slider {
  readonly label: HTMLElement
  /** Shows the setting's value in `config`. */
  readonly show: (config: Config) => void
}

/**
 * A slider that changes `setting` with configure() while it is dragged.
 * configure() validates the value, as it does any other.
 *
 * @param changed - Called after each change, to show it at once.
 */
function slider(setting: Setting, measurer: Measurer, changed: () => void): Slider {
  const { key, name, min, max, step, format } = setting
  const output = element('output')
  // The range is set before any value, which it would otherwise clamp.
  const input = element('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(step),
  })
  input.addEventListener('input', () => {
    measurer.configure({ [key]: Number(input.value) })
    changed()
  })
  return {
    label: element('label', {}, name, output, input),
    show(config) {
      output.textContent = format(config[key])
      input.value = String(config[key])
    },
  }
}

/** The HUD's rows: the metrics, and the clock with why it is stopped. */
function describe({ metrics, clock, stoppedBy }: Inspection): HTMLElement[] {
  return [
    [labels.readingTime[0], `${metrics.readingTime.toFixed(1)} s`],
    [labels.readingRatio[0], percent(metrics.readingRatio)],
    [labels.scrollDepth[0], percent(metrics.scrollDepth)],
    ['Clock', stoppedBy ? `${clock} (${stoppedBy})` : clock],
  ].flatMap(([term, value]) => [
    element('dt', { textContent: term }),
    element('dd', { textContent: value }),
  ])
}

/** A report as the HUD lists it: a milestone as configured, a summary with what it added. */
function name(report: Report): string {
  if (report.type === 'summary') return `Summary +${report.addedReadingTime} s`
  const [label, unit] = labels[report.metric]
  return `${label} ${report.value} ${unit}`
}
