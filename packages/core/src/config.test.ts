import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { defaults, parseDataset, resolveConfig } from './config.js'
import type { Config } from './types.js'

let warn: ReturnType<typeof spyOn>

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
})

describe('defaults', () => {
  it('are the documented values', () => {
    expect(defaults).toEqual({
      root: null,
      text: 'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption',
      exclude: 'table, nav, form',
      readingSpeed: 1100,
      readingZone: [0.1, 0.8],
      scrollSpeed: 400,
      scrollAverage: 200,
      scrollRelease: 500,
      coverageInterval: 3000,
      reportingThreshold: 10,
      readingTimeMilestones: [10, 30, 60, 120, 300],
      readingRatioMilestones: [25, 50, 75, 90],
      scrollDepthMilestones: [25, 50, 75, 100],
      observe: false,
    })
  })

  it('are what an empty or missing config gives, without warnings', () => {
    expect(resolveConfig({})).toEqual(defaults)
    expect(resolveConfig(undefined)).toEqual(defaults)
    expect(warn).not.toHaveBeenCalled()
  })

  it('fill in a field that is undefined, without a warning', () => {
    expect(resolveConfig({ readingSpeed: undefined }).readingSpeed).toBe(1100)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('valid values', () => {
  it('replace the defaults', () => {
    const config = resolveConfig({
      root: '#story',
      text: 'p',
      exclude: '.ad',
      readingSpeed: 900,
      readingZone: [0, 1],
      scrollSpeed: 80,
      scrollAverage: 100,
      scrollRelease: 1000,
      coverageInterval: 5000,
      reportingThreshold: 0.5,
      readingTimeMilestones: [15],
      readingRatioMilestones: [100],
      scrollDepthMilestones: [],
      observe: true,
    })
    expect(config).toEqual({
      root: '#story',
      text: 'p',
      exclude: '.ad',
      readingSpeed: 900,
      readingZone: [0, 1],
      scrollSpeed: 80,
      scrollAverage: 100,
      scrollRelease: 1000,
      coverageInterval: 5000,
      reportingThreshold: 0.5,
      readingTimeMilestones: [15],
      readingRatioMilestones: [100],
      scrollDepthMilestones: [],
      observe: true,
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('include a reading zone at either edge of the window, and the smallest one', () => {
    expect(resolveConfig({ readingZone: [0, 0.1] }).readingZone).toEqual([0, 0.1])
    expect(resolveConfig({ readingZone: [0.9, 1] }).readingZone).toEqual([0.9, 1])
    // 0.3 − 0.2 is a hair under 0.1 in floating point, and still allowed.
    expect(resolveConfig({ readingZone: [0.2, 0.3] }).readingZone).toEqual([0.2, 0.3])
    expect(warn).not.toHaveBeenCalled()
  })

  it('include a coverageInterval of a second, the shortest', () => {
    expect(resolveConfig({ coverageInterval: 1000 }).coverageInterval).toBe(1000)
    expect(warn).not.toHaveBeenCalled()
  })

  it('include a readingSpeed of a letter a minute, the slowest', () => {
    expect(resolveConfig({ readingSpeed: 1 }).readingSpeed).toBe(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('do not share a reading zone with the caller', () => {
    const zone: [number, number] = [0.2, 0.7]
    const config = resolveConfig({ readingZone: zone })
    zone[0] = 0.5
    expect(config.readingZone).toEqual([0.2, 0.7])
    expect(Object.isFrozen(config.readingZone)).toBe(true)
  })

  it('sort and de-duplicate milestone lists', () => {
    const config = resolveConfig({
      readingTimeMilestones: [60, 10, 30, 10],
      scrollDepthMilestones: [100, 25, 50, 33, 50],
    })
    expect(config.readingTimeMilestones).toEqual([10, 30, 60])
    expect(config.scrollDepthMilestones).toEqual([25, 33, 50, 100])
  })

  it('do not share a milestone list with the caller', () => {
    const list = [30, 10]
    const config = resolveConfig({ readingTimeMilestones: list })
    list.push(5)
    expect(config.readingTimeMilestones).toEqual([10, 30])
  })
})

describe('an invalid value', () => {
  const invalid: [keyof Config, unknown][] = [
    ['root', ''],
    ['root', 'p >'],
    ['root', 42],
    ['text', ''],
    ['text', 'p,,'],
    ['text', null],
    ['exclude', '::nonsense'],
    ['exclude', null],
    ['readingSpeed', 0],
    ['readingSpeed', -100],
    ['readingSpeed', Number.NaN],
    ['readingSpeed', Number.POSITIVE_INFINITY],
    ['readingSpeed', '1000'],
    // Below a letter a minute: no reader is that slow. Far enough below
    // it, a millisecond's credit rounds away, and the reading time stops a
    // hair short of a milestone, which the timer then wakes for every
    // millisecond on a page where nobody does anything.
    ['readingSpeed', 0.999],
    ['readingSpeed', 1e-300],
    ['readingSpeed', 9e-323],
    ['readingZone', 0.5],
    ['readingZone', [0.5]],
    ['readingZone', [0.1, 0.5, 0.8]],
    ['readingZone', [0.8, 0.1]],
    ['readingZone', [0.5, 0.5]],
    ['readingZone', [0.4, 0.49]],
    ['readingZone', [-0.01, 0.5]],
    ['readingZone', [0.5, 1.01]],
    ['readingZone', [Number.NaN, 0.5]],
    ['readingZone', [0, Number.POSITIVE_INFINITY]],
    ['readingZone', ['0.1', '0.8']],
    ['readingZone', '0.1 0.8'],
    ['scrollSpeed', 0],
    ['scrollAverage', -1],
    ['scrollRelease', Number.NaN],
    ['coverageInterval', 0],
    // Below a second, an idle page would check for covered text many times
    // a second, and a CMS setting can set it.
    ['coverageInterval', 1],
    ['coverageInterval', 1e-9],
    ['coverageInterval', 999.5],
    ['reportingThreshold', 0],
    ['readingTimeMilestones', [10, 0]],
    ['readingTimeMilestones', [10, Number.POSITIVE_INFINITY]],
    ['readingTimeMilestones', '10 30'],
    ['readingTimeMilestones', [10, 2.5]],
    ['readingRatioMilestones', [50, 101]],
    ['readingRatioMilestones', [-25]],
    ['readingRatioMilestones', [33.3]],
    ['scrollDepthMilestones', [Number.NaN]],
    ['scrollDepthMilestones', ['50']],
    ['scrollDepthMilestones', [25, 25.5, 50]],
    ['observe', 'true'],
    ['observe', 1],
  ]

  for (const [key, value] of invalid) {
    it(`keeps the default for ${key} = ${JSON.stringify(value) ?? String(value)}, with one warning`, () => {
      const config = resolveConfig({ [key]: value } as Partial<Config>)
      expect(config[key]).toEqual(defaults[key])
      expect(warn).toHaveBeenCalledTimes(1)
    })
  }

  it('keeps the default for a milestone list with a hole, with one warning', () => {
    // Only the JavaScript API can make a hole, as with [10, , 30] or a
    // delete. It is no positive whole number.
    for (const key of [
      'readingTimeMilestones',
      'readingRatioMilestones',
      'scrollDepthMilestones',
    ] as const) {
      warn.mockClear()
      // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested.
      const config = resolveConfig({ [key]: [10, , 30] })
      expect(config[key]).toEqual(defaults[key])
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })

  it('keeps the default for a list with a hole that a prototype fills, with one warning', () => {
    // The list's own prototype, Array.prototype or Object.prototype may have
    // an item at the hole's index, as a script or a prototype pollution bug
    // could put there. The hole is still no item of the list.
    const fillers: [string, (list: unknown[], index: number, value: number) => () => void][] = [
      [
        'its own prototype',
        (list, index, value) => {
          const prototype = Object.create(Array.prototype)
          prototype[index] = value
          Object.setPrototypeOf(list, prototype)
          return () => {}
        },
      ],
      [
        'Array.prototype',
        (_, index, value) => {
          const prototype = Array.prototype as unknown as Record<number, unknown>
          prototype[index] = value
          return () => delete prototype[index]
        },
      ],
      [
        'Object.prototype',
        (_, index, value) => {
          const prototype = Object.prototype as Record<number, unknown>
          prototype[index] = value
          return () => delete prototype[index]
        },
      ],
    ]
    for (const [, fill] of fillers) {
      for (const key of [
        'readingTimeMilestones',
        'readingRatioMilestones',
        'scrollDepthMilestones',
      ] as const) {
        warn.mockClear()
        // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested.
        const list = [10, , 30]
        const clean = fill(list, 1, 20)
        try {
          expect(resolveConfig({ [key]: list })[key]).toEqual(defaults[key])
        } finally {
          clean()
        }
        expect(warn).toHaveBeenCalledTimes(1)
      }
      warn.mockClear()
      // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested.
      const zone = [0.2, ,]
      const clean = fill(zone, 1, 0.9)
      try {
        expect(resolveConfig({ readingZone: zone as never }).readingZone).toEqual(
          defaults.readingZone,
        )
      } finally {
        clean()
      }
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })

  it('in configure() keeps the current milestones when the new list has a hole', () => {
    const current = resolveConfig({ readingTimeMilestones: [20, 40] })
    // A hole left by setting an item past the end of the list.
    const holed = [5]
    holed[2] = 15
    const changed = resolveConfig({ readingTimeMilestones: holed }, current)
    expect(changed.readingTimeMilestones).toEqual([20, 40])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('reads each milestone once, so that what is validated is what is kept', () => {
    // A getter that gives a valid milestone when it is validated and
    // something else when the list is sorted.
    let reads = 0
    const list = [10]
    Object.defineProperty(list, 1, {
      enumerable: true,
      get: () => (reads++ ? 'not a number' : 30),
    })
    const config = resolveConfig({ readingTimeMilestones: list as number[] })
    expect(config.readingTimeMilestones).toEqual([10, 30])
    expect(reads).toBe(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('in configure() keeps the current value instead of the default', () => {
    const current = resolveConfig({ readingSpeed: 900 })
    expect(resolveConfig({ readingSpeed: -1 }, current).readingSpeed).toBe(900)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('in configure() keeps the current readingSpeed for one below a letter a minute', () => {
    const current = resolveConfig({ readingSpeed: 900 })
    expect(resolveConfig({ readingSpeed: 0.5 }, current).readingSpeed).toBe(900)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('in configure() keeps the current coverageInterval for one below a second', () => {
    const current = resolveConfig({ coverageInterval: 5000 })
    expect(resolveConfig({ coverageInterval: 500 }, current).coverageInterval).toBe(5000)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('in configure() keeps the current reading zone when the new one is too small', () => {
    const current = resolveConfig({ readingZone: [0.2, 0.9] })
    expect(resolveConfig({ readingZone: [0.2, 0.25] }, current).readingZone).toEqual([0.2, 0.9])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('in configure() keeps the current milestones when one is fractional', () => {
    const current = resolveConfig({ readingRatioMilestones: [20, 40] })
    expect(
      resolveConfig({ readingRatioMilestones: [10, 12.5] }, current).readingRatioMilestones,
    ).toEqual([20, 40])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns once per invalid field and keeps the valid ones', () => {
    const config = resolveConfig({ readingSpeed: -1, readingZone: [0.5, 2], scrollSpeed: 70 })
    expect(config.readingSpeed).toBe(1100)
    expect(config.readingZone).toEqual([0.1, 0.8])
    expect(config.scrollSpeed).toBe(70)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('resolveConfig', () => {
  it('never throws, whatever it is given', () => {
    const odd: unknown[] = [null, 42, 'text', [], { readingSpeed: Symbol('x') }, { root: {} }]
    for (const input of odd) {
      expect(() => resolveConfig(input as Partial<Config>)).not.toThrow()
    }
  })

  it('ignores unknown fields', () => {
    const config = resolveConfig({ colour: 'red' } as Partial<Config>)
    expect(config).toEqual(defaults)
  })

  it('returns a frozen config', () => {
    const config = resolveConfig({})
    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.isFrozen(config.readingTimeMilestones)).toBe(true)
  })

  it('leaves the base config unchanged', () => {
    const current = resolveConfig({ readingSpeed: 900 })
    resolveConfig({ readingSpeed: 1000 }, current)
    expect(current.readingSpeed).toBe(900)
  })
})

describe('parseDataset', () => {
  /** The dataset of a script tag with these attributes. */
  const dataset = (attributes: string) => {
    document.body.innerHTML = `<script ${attributes}></script>`
    return (document.body.firstElementChild as HTMLScriptElement).dataset
  }

  /** The config that the attributes give, once validated. */
  const parsed = (attributes: string) => resolveConfig(parseDataset(dataset(attributes)).config)

  afterEach(() => {
    document.body.textContent = ''
  })

  it('reads decimal numbers', () => {
    const config = parsed(
      'data-reading-speed="900" data-scroll-speed="80" ' +
        'data-scroll-average="150" data-scroll-release="750" ' +
        'data-coverage-interval="5000" data-reporting-threshold="2.5"',
    )
    expect(config).toMatchObject({
      readingSpeed: 900,
      scrollSpeed: 80,
      scrollAverage: 150,
      scrollRelease: 750,
      coverageInterval: 5000,
      reportingThreshold: 2.5,
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('reads milestone lists as numbers separated by spaces, sorted and de-duplicated', () => {
    const config = parsed(
      'data-scroll-depth-milestones="10 20 30 40 50 60 70 80 90 100" ' +
        'data-reading-time-milestones=" 60  15\t30 15 " data-reading-ratio-milestones="33"',
    )
    expect(config.scrollDepthMilestones).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
    expect(config.readingTimeMilestones).toEqual([15, 30, 60])
    expect(config.readingRatioMilestones).toEqual([33])
    expect(warn).not.toHaveBeenCalled()
  })

  it('reads the reading zone as its top and bottom separated by spaces', () => {
    expect(parsed('data-reading-zone="0.1 0.8"').readingZone).toEqual([0.1, 0.8])
    expect(parsed('data-reading-zone=" 0  0.5 "').readingZone).toEqual([0, 0.5])
    expect(warn).not.toHaveBeenCalled()
  })

  it('reads an empty milestone list as no milestones', () => {
    expect(parsed('data-reading-ratio-milestones=""').readingRatioMilestones).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it('reads a boolean as true when it is empty or true, and false when it is false', () => {
    expect(parsed('data-observe').observe).toBe(true)
    expect(parsed('data-observe=""').observe).toBe(true)
    expect(parsed('data-observe="true"').observe).toBe(true)
    expect(parsed('data-observe="false"').observe).toBe(false)
    expect(warn).not.toHaveBeenCalled()
  })

  it('reads selectors as they are written', () => {
    const config = parsed(
      'data-root="#story" data-text="p, li" data-exclude=".ad, [data-kind=\'promo\']"',
    )
    expect(config).toMatchObject({
      root: '#story',
      text: 'p, li',
      exclude: ".ad, [data-kind='promo']",
    })
    expect(warn).not.toHaveBeenCalled()
  })

  const invalid: [string, keyof Config][] = [
    ['data-reading-speed="fast"', 'readingSpeed'],
    ['data-reading-speed=""', 'readingSpeed'],
    // A number, but too small to be a reading speed (K-41).
    ['data-reading-speed="9e-323"', 'readingSpeed'],
    ['data-reading-zone="0.5"', 'readingZone'],
    ['data-reading-zone="0.1,0.8"', 'readingZone'],
    ['data-reading-zone="0.8 0.1"', 'readingZone'],
    ['data-reading-zone="0.1 0.8 1"', 'readingZone'],
    ['data-reading-zone="top bottom"', 'readingZone'],
    ['data-reading-zone=""', 'readingZone'],
    ['data-scroll-depth-milestones="25,50"', 'scrollDepthMilestones'],
    ['data-reading-time-milestones="10 30 soon"', 'readingTimeMilestones'],
    ['data-reading-time-milestones="10 2.5"', 'readingTimeMilestones'],
    ['data-reading-ratio-milestones="25 33.3"', 'readingRatioMilestones'],
    ['data-scroll-depth-milestones="10 12.5"', 'scrollDepthMilestones'],
    ['data-observe="yes"', 'observe'],
    ['data-observe="constructor"', 'observe'],
    ['data-root=""', 'root'],
    ['data-text="p,,"', 'text'],
  ]

  for (const [attribute, key] of invalid) {
    it(`keeps the default for ${attribute}, with one warning`, () => {
      expect(parsed(attribute)[key]).toEqual(defaults[key])
      expect(warn).toHaveBeenCalledTimes(1)
    })
  }

  it('ignores data attributes that are not settings', () => {
    expect(parseDataset(dataset('data-cfasync="false" data-colour="red"')).config).toEqual({})
  })

  it('reads data-start="manual" as a measurer that is not started', () => {
    expect(parseDataset(dataset('data-start="manual"')).manual).toBe(true)
    expect(parseDataset(dataset('data-start="auto"')).manual).toBe(false)
    expect(parseDataset(dataset('')).manual).toBe(false)
  })

  it('reads only the attributes the tag has, not names on Object.prototype', () => {
    // For a name the tag does not have, the dataset gives the property of
    // its prototype chain, which ends in Object.prototype.
    const prototype = Object.prototype as Record<string, unknown>
    Object.assign(prototype, { readingSpeed: '7', start: 'manual', exclude: 'p' })
    let result: ReturnType<typeof parseDataset> | undefined
    try {
      result = parseDataset(dataset('data-scroll-speed="300"'))
    } finally {
      for (const name of ['readingSpeed', 'start', 'exclude']) delete prototype[name]
    }
    expect(result).toEqual({ config: { scrollSpeed: 300 }, manual: false })
  })

  it('turns a value that is not a string into a warning, not an error', () => {
    // A real attribute is always a string, but a dataset can be any object.
    const odd = { readingZone: [0, 2], readingTimeMilestones: 30 } as unknown as DOMStringMap
    expect(() => resolveConfig(parseDataset(odd).config)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('resolveConfig and Object.prototype', () => {
  it('takes only the fields given, not names on Object.prototype', () => {
    const prototype = Object.prototype as Record<string, unknown>
    prototype.scrollSpeed = 1
    let config: Config | undefined
    try {
      config = resolveConfig({ readingSpeed: 900 })
    } finally {
      delete prototype.scrollSpeed
    }
    expect(config?.scrollSpeed).toBe(defaults.scrollSpeed)
    expect(config?.readingSpeed).toBe(900)
  })
})
