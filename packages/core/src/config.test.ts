import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { defaults, resolveConfig } from './config.js'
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
      exclude: '',
      readingSpeed: 1100,
      readingZone: 0.667,
      scrollSpeed: 50,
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
      readingZone: 1,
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
      readingZone: 1,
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

  it('include the ends of the reading zone range', () => {
    expect(resolveConfig({ readingZone: 0.1 }).readingZone).toBe(0.1)
    expect(resolveConfig({ readingZone: 1 }).readingZone).toBe(1)
  })

  it('sort and de-duplicate milestone lists', () => {
    const config = resolveConfig({
      readingTimeMilestones: [60, 10, 30, 10],
      scrollDepthMilestones: [100, 25, 50, 25.5, 50],
    })
    expect(config.readingTimeMilestones).toEqual([10, 30, 60])
    expect(config.scrollDepthMilestones).toEqual([25, 25.5, 50, 100])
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
    ['readingZone', 0.09],
    ['readingZone', 1.01],
    ['scrollSpeed', 0],
    ['scrollAverage', -1],
    ['scrollRelease', Number.NaN],
    ['coverageInterval', 0],
    ['reportingThreshold', 0],
    ['readingTimeMilestones', [10, 0]],
    ['readingTimeMilestones', [10, Number.POSITIVE_INFINITY]],
    ['readingTimeMilestones', '10 30'],
    ['readingRatioMilestones', [50, 101]],
    ['readingRatioMilestones', [-25]],
    ['scrollDepthMilestones', [Number.NaN]],
    ['scrollDepthMilestones', ['50']],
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

  it('in configure() keeps the current value instead of the default', () => {
    const current = resolveConfig({ readingSpeed: 900 })
    expect(resolveConfig({ readingSpeed: -1 }, current).readingSpeed).toBe(900)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns once per invalid field and keeps the valid ones', () => {
    const config = resolveConfig({ readingSpeed: -1, readingZone: 2, scrollSpeed: 70 })
    expect(config.readingSpeed).toBe(1100)
    expect(config.readingZone).toBe(0.667)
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
