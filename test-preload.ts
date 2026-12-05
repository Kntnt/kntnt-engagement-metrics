/**
 * Test preload script that registers jsdom globals.
 * Used by Bun's test runner via bunfig.toml.
 */
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'https://localhost',
  pretendToBeVisual: true,
})

const { window } = dom

// Register essential DOM globals
const globalKeys = [
  'document',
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
      get: (style, key) =>
        key === 'overflowX' || key === 'overflowY'
          ? style[key] || 'visible'
          : Reflect.get(style, key),
    }),
  configurable: true,
  writable: true,
})
