/**
 * Whether the browser has every API the core needs (ADR-0005). An older
 * browser is not measured, and nothing tells the page so: mixing in figures
 * from a simpler method would make the reports harder to read than a known
 * gap. Letters are counted with `Intl.Segmenter`, sizes observed with
 * `ResizeObserver`, and the geometry batch needs `checkVisibility()`, which
 * Safari has had only since 17.4.
 *
 * @returns True if the core can measure in this browser.
 */
export const supported = (): boolean =>
  !!(globalThis.ResizeObserver && Intl.Segmenter && Element.prototype.checkVisibility)
