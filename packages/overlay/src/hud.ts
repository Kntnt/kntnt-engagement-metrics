import type { Config, Inspection, Measurer, Report } from '@kntnt/engagement-metrics'
import { element } from './dom.js'

/** The HUD's styles. It sits in a corner, away from the middle of the window. */
export const hudStyle = `
.hud {
  position: fixed;
  top: 12px;
  right: 12px;
  z-index: 2147483647;
  box-sizing: border-box;
  width: 260px;
  max-height: calc(100vh - 24px);
  overflow: auto;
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
  margin: 0 0 8px;
}
dd, output {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
label {
  display: grid;
  grid-template-columns: auto auto;
  justify-content: space-between;
}
input {
  grid-column: 1 / -1;
  width: 100%;
  margin: 0 0 4px;
}
h2 {
  margin: 8px 0 2px;
  font: inherit;
  font-weight: 600;
}
ol {
  margin: 0;
  padding-left: 20px;
}
`

/** The HUD, which shows an inspection and the latest reports. */
export interface Hud {
  readonly node: HTMLElement
  /** Shows `inspection` and `reports`, newest first. */
  draw(inspection: Inspection, reports: readonly Report[]): void
}

/**
 * The HUD: the metrics, the clock and why it is stopped, sliders for the
 * settings a developer most often tries out, and the latest reports.
 *
 * @param measurer - The measurer that the sliders configure.
 * @param changed - Called after a slider has changed a setting, to show the change at once.
 */
export function hud(measurer: Measurer, changed: () => void): Hud {
  const rows = element('dl')
  const list = element('ol')
  const sliders = settings.map((setting) => slider(setting, measurer, changed))
  const labels = sliders.map(({ label }) => label)
  // The settings the sliders show. configure() replaces them, whether from
  // a slider or from elsewhere, such as the console.
  let shown: Config | undefined
  return {
    node: element('div', { className: 'hud' }, rows, ...labels, heading('Latest reports'), list),
    draw(inspection, reports) {
      rows.replaceChildren(...describe(inspection))
      list.replaceChildren(...reports.map((report) => element('li', {}, name(report))))
      if (inspection.config === shown) return
      shown = inspection.config
      for (const { show } of sliders) show(inspection.config)
    },
  }
}

/** Names and units of the metrics, as the HUD shows them. */
const metricNames = {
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
 * The settings that the sliders change (`docs/api-contracts.md`,
 * *Overlay*). Each range holds the default with room on both sides; a value
 * outside it can still be set with configure().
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

/** A heading in the HUD. */
const heading = (text: string) => element('h2', {}, text)

/** The HUD's rows: the metrics, and the clock with why it is stopped. */
function describe({ metrics, clock, stoppedBy }: Inspection): HTMLElement[] {
  return [
    [metricNames.readingTime[0], `${metrics.readingTime.toFixed(1)} s`],
    [metricNames.readingRatio[0], percent(metrics.readingRatio)],
    [metricNames.scrollDepth[0], percent(metrics.scrollDepth)],
    ['Clock', stoppedBy ? `${clock} (${stoppedBy})` : clock],
  ].flatMap(([term, value]) => [
    element('dt', { textContent: term }),
    element('dd', { textContent: value }),
  ])
}

/** A report as the HUD lists it: a milestone as configured, a summary with what it added. */
function name(report: Report): string {
  if (report.type === 'summary') return `Summary +${report.addedReadingTime} s`
  const [label, unit] = metricNames[report.metric]
  return `${label} ${report.value} ${unit}`
}
