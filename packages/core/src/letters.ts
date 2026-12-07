/**
 * Counting letters (ADR-0004): one letter per grapheme cluster that begins
 * with a letter or a digit. Spaces and punctuation are not counted, because
 * the published reading rates are not counted with them.
 */

const startsWithLetter = /^[\p{L}\p{N}]/u
const notLetter = /[^\p{L}\p{N}]/gu

/**
 * Text in which every code point is a grapheme cluster of its own: Latin,
 * Greek and Cyrillic letters without combining marks, plus typographic
 * punctuation. The test in letters.test.ts checks every code point in it.
 * It leaves out combining marks (U+0300–036F, U+0483–0489), joiners
 * (U+200C–200D) and everything beyond U+205E, such as emoji and Hangul jamo.
 *
 * Built from a string whose backslashes are escaped, so that the built files
 * hold its ranges as ASCII escapes. A script served without a charset on a
 * page in a legacy encoding, such as windows-1252 or Shift_JIS, fails to
 * parse if it holds raw non-ASCII characters, and Bun's bundler may write the
 * `\u` escapes of a literal, a regular expression's too, as raw characters.
 * tests/build/ascii.test.ts checks the built files.
 */
// biome-ignore lint/complexity/useRegexLiterals: a literal's escapes may be built as raw characters.
const ownClusters = new RegExp('^[\\0-\\u02FF\\u0370-\\u0482\\u048A-\\u052F\\u2010-\\u205E]*$')

// Created on first use, so that merely importing the core in a browser
// without Intl.Segmenter does not throw (ADR-0005).
let segmenter: Intl.Segmenter | undefined

/**
 * Counts the letters of a text, with each run of whitespace taken as one space.
 *
 * Most text on Latin, Greek and Cyrillic pages takes a shortcut that counts
 * code points, which gives the same result as segmenting and is much cheaper
 * when the text is found, where every part of every element is counted once.
 *
 * @param text - The text of a part of an element (`text.ts`).
 * @returns The number of letters.
 */
export function countLetters(text: string): number {
  const normalised = text.replace(/\s+/g, ' ')
  if (ownClusters.test(normalised)) return normalised.replace(notLetter, '').length
  return countLettersExactly(normalised)
}

/**
 * Counts letters by segmenting into grapheme clusters. Exported for tests.
 *
 * @param text - Text with its whitespace already normalised.
 * @returns The number of letters.
 */
export function countLettersExactly(text: string): number {
  // Options without a prototype: the browser reads a member that is left
  // out from Object.prototype, where a localeMatcher that is not one would
  // make the constructor throw, and no text could be counted.
  segmenter ??= new Intl.Segmenter(undefined, {
    __proto__: null,
    granularity: 'grapheme',
  } as Intl.SegmenterOptions)
  let letters = 0
  for (const { segment } of segmenter.segment(text)) {
    if (startsWithLetter.test(segment)) letters++
  }
  return letters
}
