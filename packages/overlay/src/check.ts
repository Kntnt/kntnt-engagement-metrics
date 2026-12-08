import type { Measurer, Metrics } from '@kntnt/engagement-metrics'
import { element, fromDocument } from './dom.js'
import { percent, rows, rowsStyle } from './rows.js'
import { guard } from './warn.js'

/** What a check records when it starts. */
interface Start {
  /** `performance.now()` at the start. */
  readonly time: number
  readonly metrics: Metrics
}

/** What a check found between start and stop. */
interface Result {
  /** Seconds that passed. */
  readonly elapsed: number
  /**
   * What each metric changed by. The reading ratio and scroll depth fall
   * when text opens (ADR-0016), so theirs can be negative.
   */
  readonly added: Metrics
}

/**
 * Check mode's styles. The button sits small in the bottom right corner,
 * away from the middle of the window where the text is read and where the
 * core looks for covered text.
 */
export const checkStyle = `${rowsStyle}
.check {
  position: fixed;
  right: 12px;
  bottom: 12px;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}
.result {
  background: #fff;
  border: 1px solid #8a8a8a;
  border-radius: 4px;
  box-shadow: 0 2px 8px rgb(0 0 0 / 20%);
  padding: 8px 10px;
}
textarea {
  display: block;
  width: 260px;
  height: 140px;
  margin-top: 8px;
  font: 11px/1.3 ui-monospace, monospace;
}
`

/**
 * Check mode, for the rough check (ADR-0014): a reader presses start, reads
 * as usual, and presses stop. Only the button is in view while they read,
 * so that the reading stays as normal as possible. Stop shows the time that
 * passed beside what the measurer credited in it.
 *
 * @param measurer - The measurer whose metrics are compared.
 * @returns The panel to put in the overlay's shadow root.
 */
export function check(measurer: Measurer): HTMLElement {
  let start: Start | undefined
  const rows = element('dl')
  const copy = element('button', { type: 'button' })
  const json = element('textarea', { readOnly: true, hidden: true })
  const card = element('div', { className: 'result', hidden: true }, rows, copy, json)
  const toggle = element('button', { type: 'button', textContent: 'Start' })
  toggle.addEventListener(
    'click',
    guard(() => {
      if (start) {
        const result = compare(start, performance.now(), measurer.getMetrics())
        rows.replaceChildren(...describe(result))
        json.value = record(result, measurer)
        json.hidden = true
        copy.textContent = 'Copy JSON'
        start = undefined
      } else {
        start = { time: performance.now(), metrics: measurer.getMetrics() }
      }
      card.hidden = !!start
      toggle.textContent = start ? 'Stop' : 'Start'
    }),
  )
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(json.value)
      copy.textContent = 'Copied'
    } catch {
      // The clipboard API exists only on secure pages, such as https or
      // localhost, and a browser may refuse it. The reader can still copy
      // the JSON by hand: it is shown, selected.
      json.hidden = false
      json.select()
    }
  })
  return element('div', { className: 'check' }, card, toggle)
}

/**
 * The result as JSON, with what is needed to compare it later: the page,
 * and the settings it was measured with. Nothing is sent anywhere; the
 * reader copies it.
 */
function record(result: Result, measurer: Measurer): string {
  // Read through the prototype, for a name in the page can take their place.
  const href = fromDocument('URL')
  const title = fromDocument('title')
  const { config } = measurer.inspect()
  return JSON.stringify({ url: address(href), title, ...result, config }, null, 2)
}

/**
 * What a page's address tells about the page, and no more: an http: or
 * https: address without its query, its fragment and any user name or
 * password, the file's name of a page opened from a file, and the scheme of
 * any other. The rough check asks readers to paste the JSON in public, and
 * the rest may be what is the reader's own.
 *
 * @param href - The page's address.
 * @returns What of it to copy, or an empty string for an address that does
 *   not parse, so that Stop still offers its result.
 */
export function address(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return ''
  }
  const { protocol } = url
  // The path of a page opened from a file names the reader's own folders,
  // on a Mac with their login name, so only the file's name is kept, as the
  // rough check's log keeps it.
  if (protocol === 'file:') return url.pathname.split('/').pop() ?? ''
  // A data: address holds the whole page, and a blob: address the origin
  // that made it and a key of its own, so neither names the page in a way
  // that a reader of the JSON could open.
  if (protocol !== 'http:' && protocol !== 'https:') return protocol
  // A link to the page may carry what is the reader's own in its query or
  // fragment, such as an invitation or a newsletter's ID for its recipient.
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  return url.href
}

/** The result of a check that started at `start` and stopped at `time` with `metrics`. */
function compare(start: Start, time: number, metrics: Metrics): Result {
  return {
    elapsed: (time - start.time) / 1000,
    added: {
      readingTime: metrics.readingTime - start.metrics.readingTime,
      readingRatio: metrics.readingRatio - start.metrics.readingRatio,
      scrollDepth: metrics.scrollDepth - start.metrics.scrollDepth,
    },
  }
}

/** The result card's rows, rounded for reading at a glance. */
function describe({ elapsed, added }: Result): HTMLElement[] {
  const seconds = (value: number) => `${Math.round(value)} s`
  return rows([
    ['Time passed', seconds(elapsed)],
    ['Reading time', seconds(added.readingTime)],
    ['Reading ratio', percent(added.readingRatio)],
    ['Scroll depth', percent(added.scrollDepth)],
  ])
}
