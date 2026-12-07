import { describe, expect, it } from 'bun:test'
import { blocks, cdnProblems, cdnTags } from './snippets.js'

/**
 * The README's CDN snippets must load an exact version with a working SRI
 * hash (#51). A placeholder such as `sha384-…` passed at v2.0.0, and
 * Chromium runs a script with it unchecked, as if it had no hash at all.
 */

/** The core's file at 2.0.0 on unpkg. */
const core =
  'https://unpkg.com/@kntnt/engagement-metrics@2.0.0/dist/kntnt-engagement-metrics.min.js'

/** The same file on jsDelivr. */
const jsDelivr = core.replace('unpkg.com', 'cdn.jsdelivr.net/npm')

/** The core's latest 2.x on unpkg, which a new release can change. */
const unpinned =
  'https://unpkg.com/@kntnt/engagement-metrics@2/dist/kntnt-engagement-metrics.min.js'

/** The Matomo add-on's file at 2.0.0 on unpkg. */
const matomo =
  'https://unpkg.com/@kntnt/engagement-metrics-matomo@2.0.0/dist/kntnt-engagement-metrics-matomo.min.js'

/** The two files' hashes at 2.0.0, from the release's SRI.txt. */
const coreHash = 'sha384-39aNQXJx/CfTKlTp4dF13UgETDu2EmswBiKOU7INnMYuNDQ6sTtKNdLgJFyiZI0/'
const matomoHash = 'sha384-3hXF5+RZiVa7udd8ynsYZeU/vvpjBjEybfA8gvqrGZxZJSsmh8mrBOa/rCjTGa1i'

/** A script tag for the core with these attributes after its src. */
const coreTag = (attributes: string) => `<script src="${core}" ${attributes} defer></script>`

/** A CDN tag with this src and hash, and crossorigin. */
const tag = (src: string, integrity: string) => ({ src, integrity, crossorigin: 'anonymous' })

describe('cdnTags', () => {
  it('finds a tag by the host it loads from, also one without integrity', () => {
    expect(cdnTags(`<script src="${unpinned}" defer></script>`)).toEqual([
      { src: unpinned, integrity: null, crossorigin: null },
    ])
  })

  it('reads a tag as a browser does, in capitals and with single or no quotes', () => {
    const tag = `<SCRIPT SRC='${core}' INTEGRITY=${coreHash} CrossOrigin=anonymous></SCRIPT>`
    expect(cdnTags(tag)).toEqual([{ src: core, integrity: coreHash, crossorigin: 'anonymous' }])
  })

  it('leaves out the tags that load from the site itself, and inline scripts', () => {
    const selfHosted = [
      '<script src="/js/kntnt-engagement-metrics.min.js" defer></script>',
      '<script src="kntnt-engagement-metrics-matomo.min.js" defer></script>',
      '<script>\n  window._mtm = window._mtm || []\n</script>',
    ]
    expect(cdnTags(selfHosted.join('\n'))).toEqual([])
  })
})

describe('cdnProblems', () => {
  it('finds nothing wrong with an exact version, one SHA-384 hash and crossorigin', () => {
    expect(
      cdnProblems(cdnTags(coreTag(`integrity="${coreHash}" crossorigin="anonymous"`))),
    ).toEqual([])
  })

  it('finds a placeholder or a cut hash, which the browser takes for no hash', () => {
    for (const integrity of ['sha384-…', 'sha384-...', 'sha384-', coreHash.slice(0, -1)]) {
      const tags = cdnTags(coreTag(`integrity="${integrity}" crossorigin="anonymous"`))
      expect(cdnProblems(tags), integrity).toEqual([
        `${core} has the integrity ${integrity}, not one SHA-384 hash`,
      ])
    }
  })

  it('finds a tag with neither an exact version, integrity nor crossorigin', () => {
    expect(cdnProblems([{ src: unpinned, integrity: null, crossorigin: null }])).toEqual([
      `${unpinned} names no exact version on unpkg or jsDelivr`,
      `${unpinned} has no integrity`,
      `${unpinned} has no crossorigin`,
    ])
  })

  // The test cannot hash the released files: the core has changed since
  // 2.0.0, which the README pins. It can tell that a hash is not one file's.
  it('finds a file that unpkg and jsDelivr load with different hashes', () => {
    expect(cdnProblems([tag(core, coreHash), tag(jsDelivr, matomoHash)])).toEqual([
      `@kntnt/engagement-metrics@2.0.0/dist/kntnt-engagement-metrics.min.js has more than one hash: ${coreHash} ${matomoHash}`,
    ])
  })

  it('finds two files with the same hash', () => {
    expect(cdnProblems([tag(core, coreHash), tag(matomo, coreHash)])).toEqual([
      `@kntnt/engagement-metrics@2.0.0/dist/kntnt-engagement-metrics.min.js and @kntnt/engagement-metrics-matomo@2.0.0/dist/kntnt-engagement-metrics-matomo.min.js have the same hash, ${coreHash}`,
    ])
  })
})

describe('a README', () => {
  it('has its CDN snippets found in fences of every shape', () => {
    const readme = [
      '## From a CDN',
      '',
      '```html title="unpkg"',
      coreTag('integrity="sha384-…" crossorigin="anonymous"'),
      '```',
      '',
      '~~~html',
      `<script src="${jsDelivr}" crossorigin="anonymous" defer></script>`,
      '~~~',
      '',
      '1. Or the latest 2.x:',
      '',
      '   ```html',
      `   <script src="${unpinned}" defer></script>`,
      '   ```',
    ].join('\n')
    const found = blocks('README.md', readme)
    expect(found.map(({ heading, language }) => `${heading}: ${language}`)).toEqual([
      'From a CDN: html',
      'From a CDN: html',
      'From a CDN: html',
    ])
    expect(cdnProblems(found.flatMap(({ code }) => cdnTags(code)))).toEqual([
      `${core} has the integrity sha384-…, not one SHA-384 hash`,
      `${jsDelivr} has no integrity`,
      `${unpinned} names no exact version on unpkg or jsDelivr`,
      `${unpinned} has no integrity`,
      `${unpinned} has no crossorigin`,
    ])
  })
})
