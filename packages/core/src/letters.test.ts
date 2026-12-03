import { describe, expect, it } from 'bun:test'
import { countLetters, countLettersExactly } from './letters.js'

describe('countLetters', () => {
  it('counts letters and digits', () => {
    expect(countLetters('Read 42 pages')).toBe(11)
  })

  it('counts neither spaces nor punctuation', () => {
    expect(countLetters('“Wait — what?!” she said… (twice).')).toBe(20)
  })

  it('counts the same whatever the whitespace', () => {
    expect(countLetters('  one\n\ttwo   three\r\n')).toBe(countLetters('one two three'))
    expect(countLetters('one two three')).toBe(11)
  })

  it('counts Swedish, Greek and Cyrillic letters', () => {
    expect(countLetters('Åsa läser')).toBe(8)
    expect(countLetters('Καλημέρα')).toBe(8)
    expect(countLetters('Привет мир')).toBe(9)
  })

  it('counts a letter with combining marks as one letter', () => {
    // e + combining acute, and a + combining ring above + combining dot below
    expect(countLetters('café')).toBe(4)
    expect(countLetters('ạ̊')).toBe(1)
  })

  it('counts a Korean syllable block as one letter, composed or not', () => {
    expect(countLetters('한국어')).toBe(3)
    // 한 written as three conjoining jamo
    expect(countLetters('한')).toBe(1)
  })

  it('counts an emoji as one grapheme, which is a letter only if it begins with a digit', () => {
    // family: man, ZWJ, woman, ZWJ, girl
    expect(countLetters('\u{1F468}‍\u{1F469}‍\u{1F467}')).toBe(0)
    // thumbs up with a skin tone, and a flag
    expect(countLetters('\u{1F44D}\u{1F3FD} \u{1F1F8}\u{1F1EA}')).toBe(0)
    // keycap one: 1, variation selector, combining enclosing keycap
    expect(countLetters('1️⃣')).toBe(1)
  })

  it('counts Thai and Devanagari by grapheme cluster', () => {
    // กำ: ก + sara am, which joins the cluster before it
    expect(countLetters('กำ')).toBe(countLettersExactly('กำ'))
    expect(countLetters('नमस्ते')).toBe(countLettersExactly('नमस्ते'))
  })

  it('is 0 for an empty text', () => {
    expect(countLetters('')).toBe(0)
  })
})

describe('the shortcut', () => {
  // The shortcut counts code points for text in which every code point is its
  // own grapheme cluster. Putting each such code point between letters, and
  // after one, shows whether it joins a neighbour in the exact count.
  it('gives the exact count for every code point it accepts', () => {
    const ranges: [number, number][] = [
      [0x20, 0x2ff],
      [0x370, 0x482],
      [0x48a, 0x52f],
      [0x2010, 0x205e],
    ]
    const differ: string[] = []
    for (const [from, to] of ranges) {
      for (let code = from; code <= to; code++) {
        const char = String.fromCodePoint(code)
        const text = `a${char}a${char}`
        if (countLetters(text) !== countLettersExactly(text)) differ.push(code.toString(16))
      }
    }
    expect(differ).toEqual([])
  })

  it('gives the exact count for a realistic paragraph', () => {
    const paragraph =
      'Brysbaert (2019) measured 238 words per minute — about 1 100 letters — for “non-fiction”, ' +
      'in English; Swedish readers, på svenska, read at much the same pace. Ελληνικά, русский.'
    expect(countLetters(paragraph)).toBe(countLettersExactly(paragraph))
  })
})
