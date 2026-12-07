import { JSDOM } from 'jsdom'

// The READMEs' snippets, and those among them that load from a CDN (#51).

/** A fenced code block, with the heading it is under. */
export interface Block {
  readonly file: string
  readonly heading: string
  readonly language: string
  readonly code: string
}

/**
 * The fenced code blocks of a Markdown file: fenced with backticks or
 * tildes, with or without words after the language, and indented in a
 * list. A fence the test could not see would hide its snippet from it.
 */
export function blocks(file: string, markdown: string): Block[] {
  const found: Block[] = []
  let heading = ''
  for (const [, title, , language, code] of markdown.matchAll(
    /^#{1,6} (.*)$|^[ \t]*(`{3,}|~{3,})[ \t]*(\w*)[^\n]*\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm,
  )) {
    if (title) heading = title
    else found.push({ file, heading, language: language ?? '', code: code ?? '' })
  }
  return found
}

/** A script tag in a README snippet that loads its file from a CDN. */
export interface CdnTag {
  readonly src: string
  /** The attribute's value, or null without it. */
  readonly integrity: string | null
  /** The attribute's value, or null without it. */
  readonly crossorigin: string | null
}

/** The site a snippet is pasted into, to tell the site's own files from a CDN's. */
const site = new URL('https://site.example/')

/** Whether a script's src loads it from another host than the site's. */
function elsewhere(src: string): boolean {
  try {
    return new URL(src, site).host !== site.host
  } catch {
    // A src that is no URL is no file of the site's either.
    return true
  }
}

/**
 * The script tags in a snippet that load from a CDN: those whose src names
 * another host than the site's, whatever their other attributes. An HTML
 * parser reads them as a browser would, in any case and with any quotes, as
 * no regular expression can. A fragment runs no script and loads nothing.
 */
export function cdnTags(code: string): CdnTag[] {
  return [...JSDOM.fragment(code).querySelectorAll('script[src]')]
    .map((script) => ({
      src: script.getAttribute('src') ?? '',
      integrity: script.getAttribute('integrity'),
      crossorigin: script.getAttribute('crossorigin'),
    }))
    .filter(({ src }) => elsewhere(src))
}

/** A script-tag file at an exact version on unpkg or jsDelivr, as its URL names it. */
export interface CdnFile {
  readonly host: string
  /** The add-on's name, or '' for the core. */
  readonly addOn: string
  readonly version: string
  readonly file: string
}

/** The file a CDN tag loads, or undefined when its URL names no exact version of one. */
export function cdnFile(src: string): CdnFile | undefined {
  const [, host, addOn, version, file] =
    src.match(
      /^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net\/npm)\/@kntnt\/engagement-metrics(?:-([a-z]+))?@(\d+\.\d+\.\d+)\/dist\/([a-z-]+\.min\.js)$/,
    ) ?? []
  if (!host || !version || !file) return undefined
  return { host, addOn: addOn ?? '', version, file }
}

/**
 * One SHA-384 hash. Its 48 bytes are exactly 64 characters of base64, with
 * no padding. Chromium runs a script whose hash it cannot parse, such as the
 * placeholder `sha384-…`, as if it had none.
 */
const sha384 = /^sha384-[A-Za-z0-9+/]{64}$/

/** What is wrong with one CDN tag on its own. */
function tagProblems(tag: CdnTag): string[] {
  const problems: string[] = []
  if (!cdnFile(tag.src)) problems.push(`${tag.src} names no exact version on unpkg or jsDelivr`)
  if (tag.integrity === null) problems.push(`${tag.src} has no integrity`)
  else if (!sha384.test(tag.integrity)) {
    problems.push(`${tag.src} has the integrity ${tag.integrity}, not one SHA-384 hash`)
  }
  if (tag.crossorigin === null) problems.push(`${tag.src} has no crossorigin`)
  else if (tag.crossorigin !== 'anonymous') {
    problems.push(`${tag.src} has the crossorigin ${tag.crossorigin}, not anonymous`)
  }
  return problems
}

/**
 * What is wrong with the hashes taken together. The released files cannot
 * be hashed here: the README pins a release, and the build changes after
 * it. But a hash that is not one file's is wrong: a file has the same hash
 * on unpkg and jsDelivr, and no other file has it.
 */
function hashProblems(tags: readonly CdnTag[]): string[] {
  const hashes = new Map<string, Set<string>>()
  const files = new Map<string, Set<string>>()
  for (const { src, integrity } of tags) {
    // Each tag with a malformed src or hash is already reported on its own.
    if (!cdnFile(src) || integrity === null || !sha384.test(integrity)) continue
    const file = src.slice(src.indexOf('@kntnt/'))
    hashes.set(file, (hashes.get(file) ?? new Set()).add(integrity))
    files.set(integrity, (files.get(integrity) ?? new Set()).add(file))
  }
  const many = (map: Map<string, Set<string>>) =>
    [...map].filter(([, set]) => set.size > 1).map(([key, set]) => [key, [...set]] as const)
  return [
    ...many(hashes).map(([file, set]) => `${file} has more than one hash: ${set.join(' ')}`),
    ...many(files).map(([hash, set]) => `${set.join(' and ')} have the same hash, ${hash}`),
  ]
}

/** What is wrong with the CDN tags, one line each: none when they are right. */
export function cdnProblems(tags: readonly CdnTag[]): string[] {
  return [...tags.flatMap(tagProblems), ...hashProblems(tags)]
}
