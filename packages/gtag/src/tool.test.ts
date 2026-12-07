import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { GtagEvent } from './send.js'
import { createSender } from './tool.js'

// Each way GA4 can be on a page, stubbed with only what the add-on reads
// (docs/testing-strategy.md, ADR-0011).

type Page = Record<string, unknown>
const page = window as unknown as Page

const event: GtagEvent = {
  name: 'read_30s',
  params: { reading_time: 30, reading_ratio: 41, scroll_depth: 65 },
}

afterEach(() => {
  for (const name of ['gtag', 'dataLayer', 'myLayer', 'google_tag_manager', 'google_tag_data']) {
    delete page[name]
  }
})

describe('createSender', () => {
  it('calls a global gtag', () => {
    const gtag = mock()
    page.gtag = gtag
    createSender()(event)
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', event.params]])
  })

  it("without gtag, pushes an arguments object to the data layer, as Google's snippet does", () => {
    const dataLayer: unknown[] = [{ event: 'gtm.js' }]
    page.dataLayer = dataLayer
    createSender()(event)
    expect(dataLayer).toHaveLength(2)
    // gtag.js reads an arguments object as a command, and an array as something else.
    expect(Object.prototype.toString.call(dataLayer[1])).toBe('[object Arguments]')
    expect([...(dataLayer[1] as IArguments)]).toEqual(['event', 'read_30s', event.params])
  })

  // Tag Manager keeps the state of each data layer it reads under the
  // layer's name in google_tag_manager, beside its containers.
  const layerState = { gtmDom: true, gtmLoad: true, subscribers: 1 }

  it('pushes to the one other data layer that google_tag_manager names', () => {
    const dataLayer: unknown[] = []
    const myLayer: unknown[] = []
    Object.assign(page, {
      dataLayer,
      myLayer,
      google_tag_manager: { 'GTM-ABC123': { dataLayer: { get() {} } }, myLayer: layerState },
    })
    createSender()(event)
    expect(dataLayer).toEqual([])
    expect(myLayer.map((command) => [...(command as IArguments)])).toEqual([
      ['event', 'read_30s', event.params],
    ])
  })

  it('pushes to dataLayer when google_tag_manager names more than one data layer', () => {
    const dataLayer: unknown[] = []
    const myLayer: unknown[] = []
    Object.assign(page, {
      dataLayer,
      myLayer,
      google_tag_manager: { dataLayer: layerState, myLayer: layerState },
    })
    createSender()(event)
    expect(dataLayer).toHaveLength(1)
    expect(myLayer).toEqual([])
  })
})

describe('send_to', () => {
  /** What the stubbed gtag was called with, once. */
  const sent = () => {
    const gtag = mock()
    page.gtag = gtag
    return gtag
  }

  it("holds the G- IDs among the destinations of google_tag_data's containers", () => {
    const gtag = sent()
    page.google_tag_data = {
      tidr: {
        container: {
          'GT-XYZ789': { state: 2, containers: ['GT-XYZ789'], destinations: ['G-AAA111', 'AW-1'] },
          'GTM-ABC123': { state: 2, containers: ['GTM-ABC123'], destinations: ['G-BBB222'] },
        },
      },
    }
    createSender()(event)
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', { ...event.params, send_to: ['G-AAA111', 'G-BBB222'] }],
    ])
  })

  it('holds the keys of google_tag_manager that begin with G-', () => {
    const gtag = sent()
    page.google_tag_manager = {
      'GTM-ABC123': {},
      'G-CCC333': {},
      dataLayer: { subscribers: 2 },
      'G-DDD444': {},
    }
    createSender()(event)
    expect(gtag.mock.calls[0]?.[2]).toEqual({ ...event.params, send_to: ['G-CCC333', 'G-DDD444'] })
  })

  it('holds each ID once when both globals have it', () => {
    const gtag = sent()
    page.google_tag_data = {
      tidr: { container: { 'GT-XYZ789': { destinations: ['G-AAA111', 'G-BBB222'] } } },
    }
    page.google_tag_manager = { 'G-BBB222': {}, 'G-AAA111': {}, 'G-CCC333': {} }
    createSender()(event)
    expect(gtag.mock.calls[0]?.[2]).toEqual({
      ...event.params,
      send_to: ['G-AAA111', 'G-BBB222', 'G-CCC333'],
    })
  })

  it('holds the configured IDs as given, instead of those on the page', () => {
    const gtag = sent()
    page.google_tag_manager = { 'G-CCC333': {} }
    createSender(['G-EEE555', 'G-FFF666'])(event)
    expect(gtag.mock.calls[0]?.[2]).toEqual({ ...event.params, send_to: ['G-EEE555', 'G-FFF666'] })
  })

  it('is left out when no ID is configured or found, so that every configured ID gets it', () => {
    const gtag = sent()
    page.google_tag_manager = { 'GTM-ABC123': {}, dataLayer: { subscribers: 1 } }
    page.google_tag_data = { tidr: { container: { 'GTM-ABC123': { destinations: ['AW-1'] } } } }
    createSender([])(event)
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', event.params]])
  })
})

describe('problems', () => {
  let warn: ReturnType<typeof spyOn>

  beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('catches a throwing gtag, and warns once', () => {
    page.gtag = () => {
      throw new Error('blocked')
    }
    const send = createSender()
    expect(() => {
      send(event)
      send(event)
    }).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('catches a gtag that throws something that cannot be turned into a string', () => {
    for (const thrown of [Symbol('broken'), Object.create(null)]) {
      warn.mockClear()
      page.gtag = () => {
        throw thrown
      }
      const send = createSender()
      expect(() => {
        send(event)
        send(event)
      }).not.toThrow()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]).toContain(thrown)
    }
  })

  it('without gtag or a data layer, sends nothing, and warns once', () => {
    const send = createSender(['G-EEE555'])
    send(event)
    send(event)
    // Nothing of GA's is created, which would make the page look as if GA were there.
    expect(Object.keys(page).filter((name) => /gtag|dataLayer|google/.test(name))).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends once GA has loaded late', () => {
    const send = createSender()
    send(event)
    const gtag = mock()
    page.gtag = gtag
    send(event)
    expect(gtag).toHaveBeenCalledTimes(1)
  })
})
