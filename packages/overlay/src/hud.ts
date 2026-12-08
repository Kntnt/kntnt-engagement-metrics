import type { Config, Inspection, Measurer, Report } from '@kntnt/engagement-metrics'
import { element } from './dom.js'
import { percent, rows, rowsStyle } from './rows.js'
import { guard } from './warn.js'

/** The HUD's styles. It sits in a corner, away from the middle of the window. */
export const hudStyle = `${rowsStyle}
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
 * @returns The HUD, to put in the overlay's shadow root and draw.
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

/** A setting that a slider changes. */
interface Setting {
  readonly name: string
  readonly min: number
  readonly max: number
  readonly step: number
  /** The slider's value for `config`. */
  readonly value: (config: Config) => number
  /** The settings to configure when the slider moves to `value`, from those in `config`. */
  readonly change: (value: number, config: Config) => Partial<Config>
  /** The slider's value as the HUD shows it. */
  readonly format: (value: number) => string
}

/** How a slider reads and changes a setting that is one number. */
const number = (key: 'readingSpeed' | 'scrollSpeed') => ({
  value: (config: Config) => config[key],
  change: (value: number) => ({ [key]: value }),
})

/** What the zone's sliders share: whole percent of the window's height. */
const zone = { min: 0, max: 100, step: 1, format: (value: number) => `${value} %` }

/**
 * The settings that the sliders change (`docs/api-contracts.md`,
 * *Overlay*). Each range holds the default with room on both sides; a value
 * outside it can still be set with configure().
 *
 * The reading zone is one setting, its top and bottom, so each of its two
 * sliders sends both. Each stops 0.1 of the window short of the other end,
 * the smallest zone configure() accepts, so the top never reaches the bottom.
 */
const settings: readonly Setting[] = [
  {
    ...number('readingSpeed'),
    name: 'Reading speed',
    min: 200,
    max: 3000,
    step: 50,
    format: (value) => `${value} letters/min`,
  },
  {
    ...zone,
    name: 'Zone top',
    max: 90,
    value: ({ readingZone: [top] }) => Math.round(top * 100),
    change: (value, { readingZone: [, bottom] }) => ({
      readingZone: [Math.min(value / 100, bottom - 0.1), bottom],
    }),
  },
  {
    ...zone,
    name: 'Zone bottom',
    min: 10,
    value: ({ readingZone: [, bottom] }) => Math.round(bottom * 100),
    change: (value, { readingZone: [top] }) => ({
      readingZone: [top, Math.max(value / 100, top + 0.1)],
    }),
  },
  {
    ...number('scrollSpeed'),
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
  const { name, min, max, step, value, change, format } = setting
  const output = element('output')
  // The range is set before any value, which it would otherwise clamp.
  const input = element('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(step),
  })
  // The settings last shown, which a change starts from, such as the
  // zone's other end. The HUD shows them before a slider can be moved.
  let shown: Config | undefined
  input.addEventListener(
    'input',
    guard(() => {
      if (!shown) return
      measurer.configure(change(Number(input.value), shown))
      changed()
    }),
  )
  return {
    label: element('label', {}, name, output, input),
    show(config) {
      shown = config
      output.textContent = format(value(config))
      input.value = String(value(config))
    },
  }
}

/** A heading in the HUD. */
const heading = (text: string) => element('h2', {}, text)

/** The HUD's rows: the metrics, and the clock with why it is stopped. */
function describe({ metrics, clock, stoppedBy }: Inspection): HTMLElement[] {
  return rows([
    [metricNames.readingTime[0], `${metrics.readingTime.toFixed(1)} s`],
    [metricNames.readingRatio[0], percent(metrics.readingRatio)],
    [metricNames.scrollDepth[0], percent(metrics.scrollDepth)],
    ['Clock', stoppedBy ? `${clock} (${stoppedBy})` : clock],
  ])
}

/** A report as the HUD lists it: a milestone as configured, a summary with what it added. */
function name(report: Report): string {
  if (report.type === 'summary') return `Summary +${report.addedReadingTime} s`
  const [label, unit] = metricNames[report.metric]
  return `${label} ${report.value} ${unit}`
}
