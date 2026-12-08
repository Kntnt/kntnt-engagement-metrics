import { describe, expect, it } from 'bun:test'
import { address } from './check.js'

// Check mode copies the page's address into JSON that the rough check asks
// readers to paste in public, so it keeps only what tells which page was
// read. overlay.test.ts covers that check mode copies it.

describe('address', () => {
  // A link to the page may carry what is the reader's own, such as an
  // invitation or a newsletter's ID for its recipient.
  it('keeps an https: address without its query and fragment', () => {
    expect(address('https://example.com/story.html?invite=reader-4711&mc_eid=99#from=alice')).toBe(
      'https://example.com/story.html',
    )
  })

  it('keeps an http: address without its user name and password', () => {
    expect(address('http://reader:secret@localhost:8080/en/story.html?x=1#top')).toBe(
      'http://localhost:8080/en/story.html',
    )
  })

  // The path of a page opened from a file names the reader's own folders,
  // on a Mac with their login name. The rough check's log keeps the file's
  // name too.
  for (const href of [
    'file:///Users/reader/private-project/rough-check/en/story.html?invite=4711#top',
    'file:///C:/Users/reader/Documents/story.html',
    'file://fileserver/home/reader/story.html',
  ]) {
    it(`keeps only the file's name of ${href}`, () => {
      expect(address(href)).toBe('story.html')
    })
  }

  // A data: address holds the whole page, and a blob: address the origin
  // that made it and a key of its own. Neither names the page in a way a
  // reader of the JSON can open.
  for (const [href, scheme] of [
    ['data:text/html,<title>Draft</title><p>The whole private story', 'data:'],
    ['blob:https://localhost/1f0e3c2a-8b4d-4c6e-9a7f-2d5b8c1e4f60', 'blob:'],
    ['about:srcdoc', 'about:'],
  ] as const) {
    it(`keeps only the scheme of ${scheme} pages`, () => {
      expect(address(href)).toBe(scheme)
    })
  }

  // Check mode still offers its result, without an address.
  for (const href of [
    '',
    'story.html',
    '/rough-check/en/story.html',
    'http://',
    'not an address',
  ]) {
    it(`gives an empty address, and throws nothing, for "${href}", an address that does not parse`, () => {
      expect(address(href)).toBe('')
    })
  }
})
