/**
 * Test preload script that registers jsdom globals.
 * Used by Bun's test runner via bunfig.toml.
 */
import { afterEach, expect } from 'bun:test'
import { JSDOM } from 'jsdom'
import { takeCaught as takeCoreCaught } from './packages/core/src/warn.ts'
import { takeCaught as takeGtagCaught } from './packages/gtag/src/warn.ts'
import { takeCaught as takeMatomoCaught } from './packages/matomo/src/warn.ts'
import { takeCaught as takeOverlayCaught } from './packages/overlay/src/warn.ts'

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'https://localhost',
  pretendToBeVisual: true,
})

const { window } = dom

// Register essential DOM globals
const globalKeys = [
  'document',
  // The library reads the document's properties through Document.prototype,
  // and takes its own tag only if it is an HTMLScriptElement.
  'Document',
  'HTMLScriptElement',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'DocumentFragment',
  'DOMParser',
  'MutationObserver',
  'NodeFilter',
  'NodeList',
  'HTMLCollection',
  'Text',
  'Comment',
  'navigator',
  // jsdom's addEventListener accepts only its own AbortSignal as `signal`.
  'AbortController',
  'AbortSignal',
  // The overlay styles its shadow root with a constructable stylesheet where
  // the browser can adopt one, as jsdom can since version 31.
  'CSSStyleSheet',
] as const

for (const key of globalKeys) {
  if (key in window) {
    Object.defineProperty(globalThis, key, {
      value: (window as Record<string, unknown>)[key],
      configurable: true,
      writable: true,
    })
  }
}

Object.defineProperty(globalThis, 'window', { value: window, configurable: true, writable: true })
Object.defineProperty(globalThis, 'self', { value: window, configurable: true, writable: true })

// jsdom has no layout and no Element.checkVisibility(), which the geometry
// batch calls. Everything counts as rendered there.
window.Element.prototype.checkVisibility ??= () => true
// The geometry batch also reads computed styles, to tell which text is
// rendered and which elements clip it. jsdom computes no overflow-x or
// overflow-y unless it is set, where a browser computes visible: nothing
// clips there.
Object.defineProperty(globalThis, 'getComputedStyle', {
  value: (element: Element, pseudo?: string | null) =>
    new Proxy(window.getComputedStyle(element, pseudo), {
      get: (style, key) => {
        if (key === 'overflowX' || key === 'overflowY') return style[key] || 'visible'
        // jsdom's methods, such as getPropertyValue(), refuse a this that is
        // not its own object, as the proxy is not.
        const value = Reflect.get(style, key)
        return typeof value === 'function' ? value.bind(style) : value
      },
    }),
  configurable: true,
  writable: true,
})

// The library reads the document through Document.prototype, which no name
// in the page can shadow, so the tests override its properties there, such
// as visibilityState. jsdom's own are put back after each test.
const jsdomDocument = Object.getOwnPropertyDescriptors(window.Document.prototype)

// Each package's guard catches the errors that it did not foresee, so that
// none reaches the page. In a test it must catch none: it would hide a fault.
const guards = [
  ['the core', takeCoreCaught],
  ['the GA4 add-on', takeGtagCaught],
  ['the Matomo add-on', takeMatomoCaught],
  ['the overlay', takeOverlayCaught],
] as const

afterEach(() => {
  const prototype = window.Document.prototype
  for (const key of Reflect.ownKeys(prototype)) {
    if (!(key in jsdomDocument)) Reflect.deleteProperty(prototype, key)
  }
  for (const key of Reflect.ownKeys(jsdomDocument)) {
    const descriptor = jsdomDocument[key as keyof typeof jsdomDocument]
    if (descriptor) Object.defineProperty(prototype, key, descriptor)
  }
  for (const [name, taken] of guards) {
    expect(taken(), `${name} caught an error that it did not foresee`).toBe(false)
  }
})
