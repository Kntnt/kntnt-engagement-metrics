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
    createSender().send(event)
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', event.params]])
  })

  it("without gtag, pushes an arguments object to the data layer, as Google's snippet does", () => {
    const dataLayer: unknown[] = [{ event: 'gtm.js' }]
    page.dataLayer = dataLayer
    createSender().send(event)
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
    createSender().send(event)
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
    createSender().send(event)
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
    createSender().send(event)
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
    createSender().send(event)
    expect(gtag.mock.calls[0]?.[2]).toEqual({ ...event.params, send_to: ['G-CCC333', 'G-DDD444'] })
  })

  it('holds each ID once when both globals have it', () => {
    const gtag = sent()
    page.google_tag_data = {
      tidr: { container: { 'GT-XYZ789': { destinations: ['G-AAA111', 'G-BBB222'] } } },
    }
    page.google_tag_manager = { 'G-BBB222': {}, 'G-AAA111': {}, 'G-CCC333': {} }
    createSender().send(event)
    expect(gtag.mock.calls[0]?.[2]).toEqual({
      ...event.params,
      send_to: ['G-AAA111', 'G-BBB222', 'G-CCC333'],
    })
  })

  it('holds only the configured IDs that are loaded on the page, in their order', () => {
    const gtag = sent()
    page.google_tag_manager = { 'G-CCC333': {}, 'G-AAA111': {} }
    page.google_tag_data = { tidr: { container: { 'GT-XYZ789': { destinations: ['G-FFF666'] } } } }
    createSender(['G-FFF666', 'G-EEE555', 'G-AAA111']).send(event)
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', { ...event.params, send_to: ['G-FFF666', 'G-AAA111'] }],
    ])
  })

  it('is left out when no ID is configured or found, so that every configured ID gets it', () => {
    const gtag = sent()
    page.google_tag_manager = { 'GTM-ABC123': {}, dataLayer: { subscribers: 1 } }
    page.google_tag_data = { tidr: { container: { 'GTM-ABC123': { destinations: ['AW-1'] } } } }
    createSender([]).send(event)
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', event.params]])
  })
})

describe('Object.prototype', () => {
  // A prototype pollution bug elsewhere on the page can add plain values to
  // Object.prototype, from a URL or from JSON. window inherits them where
  // Google's tag has not set its globals, and every object inside them
  // where it lacks a property of its own.
  let warn: ReturnType<typeof spyOn>

  beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  /** Runs `act` with `properties` on Object.prototype, and removes them again. */
  const polluted = (properties: Record<string, unknown>, act: () => void) => {
    const prototype = Object.prototype as Record<string, unknown>
    Object.assign(prototype, properties)
    try {
      act()
    } finally {
      for (const name of Object.keys(properties)) delete prototype[name]
    }
  }

  it("takes no ID from Google's globals there", () => {
    const gtag = mock()
    page.gtag = gtag
    polluted(
      {
        google_tag_manager: { 'G-ATTACKER': {} },
        google_tag_data: { tidr: { container: { x: { destinations: ['G-ATTACKER2'] } } } },
      },
      () => createSender().send(event),
    )
    expect(gtag.mock.calls).toEqual([['event', 'read_30s', event.params]])
  })

  it("takes no ID from there at any step inside Google's globals", () => {
    const gtag = mock()
    page.gtag = gtag
    const destinations = { destinations: ['G-ATTACKER'] }
    // Each of Google's globals as the page has it, and what the pollution
    // adds below the last step that the page has.
    const cases = [
      [{}, { tidr: { container: { x: destinations } } }],
      [{ tidr: {} }, { container: { x: destinations } }],
      [{ tidr: { container: { x: {} } } }, destinations],
    ] as const
    for (const [data, pollution] of cases) {
      page.google_tag_data = data
      polluted(pollution, () => createSender().send(event))
    }
    expect(gtag.mock.calls).toEqual(cases.map(() => ['event', 'read_30s', event.params]))
  })

  it('takes no ID from there, nor from Array.prototype, for a hole in a list of destinations', () => {
    const gtag = mock()
    page.gtag = gtag
    // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested.
    const destinations = [, 'G-AAA111']
    page.google_tag_data = { tidr: { container: { 'GT-XYZ789': { destinations } } } }
    polluted({ 0: 'G-ATTACKER' }, () => createSender().send(event))
    const array = Array.prototype as unknown as Record<number, unknown>
    array[0] = 'G-ATTACKER2'
    try {
      createSender().send(event)
    } finally {
      delete array[0]
    }
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', { ...event.params, send_to: ['G-AAA111'] }],
      ['event', 'read_30s', { ...event.params, send_to: ['G-AAA111'] }],
    ])
  })

  it('takes no data layer state from there', () => {
    // With subscribers on every object, each of Tag Manager's containers
    // would look like the state of a data layer of the same name.
    const dataLayer: unknown[] = []
    Object.assign(page, { dataLayer, google_tag_manager: { 'GTM-ABC123': {} } })
    polluted({ subscribers: 1 }, () => createSender().send(event))
    expect(dataLayer).toHaveLength(1)
  })

  it('takes no data layer from there', () => {
    const polluting: unknown[] = []
    polluted({ dataLayer: polluting }, () => createSender().send(event))
    expect(polluting).toEqual([])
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
    const { send } = createSender()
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
      const { send } = createSender()
      expect(() => {
        send(event)
        send(event)
      }).not.toThrow()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]).toContain(thrown)
    }
  })

  it("catches Google's globals that throw something that cannot be turned into a string, also while events wait", () => {
    for (const thrown of [Symbol('broken'), Object.create(null)]) {
      warn.mockClear()
      page.gtag = mock()
      page.google_tag_manager = new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw thrown
          },
          ownKeys() {
            throw thrown
          },
        },
      )
      for (const sender of [createSender(), createSender(['G-AAA111'])]) {
        expect(() => {
          sender.send(event)
          sender.flush()
          sender.end()
        }).not.toThrow()
      }
      delete page.google_tag_manager
      expect(warn.mock.calls.some((call: unknown[]) => call.includes(thrown))).toBe(true)
    }
  })

  it('without gtag or a data layer, sends nothing, and warns once', () => {
    const { send } = createSender()
    send(event)
    send(event)
    // Nothing of GA's is created, which would make the page look as if GA were there.
    expect(Object.keys(page).filter((name) => /gtag|dataLayer|google/.test(name))).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends once GA has loaded late', () => {
    const { send } = createSender()
    send(event)
    const gtag = mock()
    page.gtag = gtag
    send(event)
    expect(gtag).toHaveBeenCalledTimes(1)
  })
})

describe('configured IDs that the page has not loaded', () => {
  // A configured ID gets events only once the page has loaded it, as when
  // a site loads GA after the visitor consents (ADR-0011). Sent to an ID
  // that is not loaded, an event would make Google's tag load GA for it.
  let warn: ReturnType<typeof spyOn>
  let gtag: ReturnType<typeof mock>

  const later: GtagEvent = { name: 'read_time', params: { read_seconds: 12, ...event.params } }

  /** The page loads these G- IDs, as Google's tag registers them. */
  const load = (...ids: string[]) => {
    page.google_tag_manager = Object.fromEntries(ids.map((id) => [id, {}]))
  }

  beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
    gtag = mock()
    page.gtag = gtag
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('holds the events while none is loaded, and sends them with the next once one is', () => {
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    expect(gtag).not.toHaveBeenCalled()
    load('G-EEE555')
    sender.send(later)
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', { ...event.params, send_to: ['G-EEE555'] }],
      ['event', 'read_time', { ...later.params, send_to: ['G-EEE555'] }],
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('sends what waits when flushed, once one is loaded', () => {
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    sender.flush()
    expect(gtag).not.toHaveBeenCalled()
    load('G-EEE555')
    sender.flush()
    sender.flush()
    expect(gtag.mock.calls).toEqual([
      ['event', 'read_30s', { ...event.params, send_to: ['G-EEE555'] }],
    ])
  })

  it('holds the events while GA4 itself is not on the page, without a warning', () => {
    delete page.gtag
    load('G-EEE555')
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    page.gtag = gtag
    sender.flush()
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('drops what waits when the page view ends, never sent without send_to, with one warning', () => {
    load('G-CCC333')
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    sender.send(later)
    sender.end()
    sender.send(event)
    sender.end()
    // Nothing waits any longer, so an ID loaded now gets nothing.
    load('G-EEE555')
    sender.flush()
    expect(gtag).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends what waits when the page view ends, if one is loaded by then', () => {
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    load('G-EEE555')
    sender.end()
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('never matches an ID that is not a G- measurement ID', () => {
    load('GTM-ABC123', 'AW-1')
    const sender = createSender(['GTM-ABC123', 'AW-1'])
    sender.send(event)
    sender.flush()
    expect(gtag).not.toHaveBeenCalled()
  })

  it('sends each event once, also when gtag sends a report back', () => {
    load('G-EEE555')
    const sender = createSender(['G-EEE555'])
    page.gtag = (...command: unknown[]) => {
      gtag(...command)
      if (gtag.mock.calls.length === 1) sender.send(later)
    }
    sender.send(event)
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_30s', 'read_time'])
  })

  it('sends the rest of what waits when gtag throws on one', () => {
    const sender = createSender(['G-EEE555'])
    sender.send(event)
    sender.send(later)
    load('G-EEE555')
    let first = true
    page.gtag = (...command: unknown[]) => {
      if (first) {
        first = false
        throw new Error('blocked')
      }
      gtag(...command)
    }
    sender.flush()
    expect(gtag.mock.calls.map(([, name]) => name)).toEqual(['read_time'])
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
