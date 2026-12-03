import type { Page } from '@playwright/test'

/**
 * Stubs of the ways GA4 can be on a page, with only what the GA4 add-on
 * reads (docs/testing-strategy.md, *Analytics stubs*; ADR-0011). Each
 * records what reaches it instead of sending anything.
 *
 * - `gtag`: a global `gtag`, as Google's snippet or a plugin defines it.
 * - `dataLayer`: only the data layer, as some installs leave it.
 * - `tagManager`: the data layer and Tag Manager's globals, with the G- IDs
 *   G-AAA111 and G-BBB222 loaded, beside a Tag Manager and an Ads ID.
 */
export type Ga4Install = 'gtag' | 'dataLayer' | 'tagManager'

/** The G- IDs that the `tagManager` stub has loaded. */
export const loadedIds = ['G-AAA111', 'G-BBB222']

/** One GA4 event as it reached the stub. */
export interface Ga4Event {
  /** Through the page's `gtag`, or pushed to the data layer. */
  readonly via: 'gtag' | 'dataLayer'
  /** Whether a data layer push was an arguments object, which gtag.js reads as a command. */
  readonly command: boolean
  readonly name: string
  readonly params: Record<string, unknown>
}

interface Global {
  dataLayer: unknown[]
  gtagCalls: unknown[][]
}

/** Installs a GA4 stub in the page before its scripts run. Call it before open(). */
export async function stubGa4(page: Page, install: Ga4Install): Promise<void> {
  await page.addInitScript((install) => {
    const page = window as unknown as Global & Record<string, unknown>
    page.dataLayer = []
    if (install === 'gtag') {
      page.gtagCalls = []
      page.gtag = (...command: unknown[]) => page.gtagCalls.push(command)
    }
    if (install !== 'tagManager') return
    // The shape Google's tag leaves, as seen in gtag.js on 2026-12-03: the
    // state of each loaded ID and of the data layer in google_tag_manager,
    // and each container's destinations in google_tag_data. Each global
    // holds one of the IDs here, so that both are shown to be read.
    page.google_tag_manager = {
      'GTM-ABC123': { dataLayer: { get() {} } },
      'G-AAA111': {},
      dataLayer: { gtmDom: true, gtmLoad: true, subscribers: 1 },
    }
    page.google_tag_data = {
      tidr: {
        container: {
          'GTM-ABC123': {
            state: 2,
            containers: ['GTM-ABC123'],
            destinations: ['G-BBB222', 'AW-1'],
          },
        },
      },
    }
  }, install)
}

/** The GA4 events that have reached the stub, in order. */
export async function ga4Events(page: Page): Promise<Ga4Event[]> {
  return page.evaluate(() => {
    const page = window as unknown as Global
    const event = (via: Ga4Event['via'], command: boolean, [type, name, params]: unknown[]) =>
      type === 'event' ? [{ via, command, name, params } as Ga4Event] : []
    return [
      ...(page.gtagCalls ?? []).flatMap((call) => event('gtag', false, call)),
      ...page.dataLayer.flatMap((push) => {
        const command = Object.prototype.toString.call(push) === '[object Arguments]'
        return Array.isArray(push) || command ? event('dataLayer', command, [...(push as [])]) : []
      }),
    ]
  })
}
