import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { defaults } from './config.js'
import { findText } from './text.js'

let warn: ReturnType<typeof spyOn>

beforeEach(() => {
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
  document.body.textContent = ''
})

const page = (html: string) => {
  document.body.innerHTML = html
}

const find = (config: Partial<typeof defaults> = {}) => findText({ ...defaults, ...config })

/** The id of each text element found, with all its letters, rendered or not. */
const found = (config: Partial<typeof defaults> = {}) =>
  find(config).texts.map((text) => [text.node.id, text.allLetters])

describe('the text root', () => {
  it('is the first article', () => {
    page('<main><p id="m">Main</p><article id="a"><p>A</p></article><article></article></main>')
    expect(find().root.id).toBe('a')
  })

  it('is the first main when there is no article', () => {
    page('<div><p>Out</p></div><main id="m"><p>In</p></main><main></main>')
    expect(find().root.id).toBe('m')
  })

  it('is the body when there is neither article nor main', () => {
    page('<div><p>Text</p></div>')
    expect(find().root).toBe(document.body)
  })

  it('is what config.root selects', () => {
    page('<article><p>A</p></article><div id="story"><p>S</p></div>')
    expect(find({ root: '#story' }).root.id).toBe('story')
  })

  it('falls back to the body, with a warning, when config.root matches nothing', () => {
    page('<article><p>A</p></article>')
    expect(find({ root: '#missing' }).root).toBe(document.body)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('names the setting in that warning without quoting its value', () => {
    // The value may come from a CMS setting that the person who wrote it
    // could not otherwise put on the page, such as lines of their own.
    page('<article><p>A</p></article>')
    find({ root: '#missing /*\n\nYour session has expired.\n\n*/' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/missing|session|\n/)
    expect(warn.mock.calls.flat().join(' ')).toContain('root')
  })
})

describe('the text', () => {
  it('is what config.text selects inside the root, with its letters', () => {
    page(`
      <header><h1 id="site">Site</h1></header>
      <article>
        <h1 id="title">A title</h1>
        <p id="first">First paragraph.</p>
        <ul><li id="item">An item</li></ul>
        <blockquote id="quote">Quoted</blockquote>
        <figure><figcaption id="caption">Caption</figcaption></figure>
      </article>
      <footer><p id="footer">Footer</p></footer>`)
    expect(found()).toEqual([
      ['title', 6],
      ['first', 14],
      ['item', 6],
      ['quote', 6],
      ['caption', 7],
    ])
  })

  it('leaves out what matches config.exclude, and everything inside it', () => {
    page(`
      <article>
        <p id="keep">Kept</p>
        <p id="ad" class="ad">Advert</p>
        <aside class="related"><p id="inside">Related</p></aside>
      </article>`)
    expect(found({ exclude: '.ad, .related' })).toEqual([['keep', 4]])
  })

  it('leaves out tables, navigation and forms by default, also the text inside them', () => {
    page(`
      <article>
        <p id="keep">Kept</p>
        <table><tr><td><p id="cell">Cell</p></td></tr></table>
        <nav><ul><li id="toc">Contents</li></ul></nav>
        <form><p id="field">Your name</p></form>
      </article>`)
    expect(found()).toEqual([['keep', 4]])
  })

  it("replaces the default with a site's own exclude", () => {
    page(`
      <article>
        <p id="keep">Kept</p>
        <p id="ad" class="ad">Advert</p>
        <table><tr><td><p id="cell">Cell</p></td></tr></table>
      </article>`)
    expect(found({ exclude: '.ad' })).toEqual([
      ['keep', 4],
      ['cell', 4],
    ])
  })

  it('matches config.exclude only inside the root, so a form or a table around it leaves nothing out', () => {
    // As ASP.NET Web Forms puts the whole page in a form, and old sites lay
    // it out in a table.
    page(`
      <form>
        <table><tr><td>
          <article>
            <p id="keep">Kept</p>
            <table><tr><td><p id="cell">Cell</p></td></tr></table>
          </article>
        </td></tr></table>
      </form>`)
    expect(found()).toEqual([['keep', 4]])
  })

  it('never leaves out the root itself, as when config.root selects a form', () => {
    page(`
      <form id="content">
        <p id="keep">Kept</p>
        <nav><ul><li id="toc">Contents</li></ul></nav>
      </form>`)
    expect(found({ root: '#content' })).toEqual([['keep', 4]])
  })

  it('matches config.exclude for parts only inside the root too', () => {
    page(`
      <div class="ad">
        <article><p id="item">Kept <span class="ad">Advert</span></p></article>
      </div>`)
    expect(found({ exclude: '.ad' })).toEqual([['item', 4]])
  })

  it('leaves out a form inside the body as root, even one around all the text', () => {
    // A page without an article or a main has the body as its root, so a
    // site whose whole page is a form sets config.root.
    page('<form><p id="field">Your name</p></form>')
    expect(found()).toEqual([])
  })

  it('matches config.exclude once, however much text and how many parts there are', () => {
    // A slow selector, as with :has(), matched for each text element and
    // each part, made the start grow with the square of the page.
    page(
      `<article>${'<p>Text with <b>a part</b> <span class="ad">Advert</span>.</p>'.repeat(200)}</article>`,
    )
    const methods = ['closest', 'matches', 'querySelector', 'querySelectorAll'] as const
    const spies = methods.map((method) => spyOn(Element.prototype, method))
    try {
      expect(find({ exclude: '.ad' }).texts.map((text) => text.allLetters)).toEqual(
        Array(200).fill(13),
      )
      const matched = spies.flatMap((spy) => spy.mock.calls).filter(([s]) => s === '.ad')
      expect(matched).toHaveLength(1)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('walks text elements without letters nested in one another once, however deep', () => {
    // Markup without letters, such as quotes nested in a comment, was walked
    // again for every level, which grew with the cube of the depth.
    const walks = (depth: number) => {
      page(
        `<article><p>Kept</p>${'<blockquote>\n'.repeat(depth)}${'</blockquote>'.repeat(depth)}</article>`,
      )
      const walker = spyOn(Document.prototype, 'createTreeWalker')
      try {
        expect(found()).toEqual([['', 4]])
        return walker.mock.calls.length
      } finally {
        walker.mockRestore()
      }
    }
    expect(walks(100)).toBe(walks(1))
  })

  it('leaves out the letters of parts that match config.exclude', () => {
    page(`
      <article>
        <ul><li id="item">Question? <span class="ad">Advert</span><div><b>Answer</b> here.</div></li></ul>
        <p id="ad"><span class="ad">Advert</span> — </p>
      </article>`)
    // An element whose letters all match exclude is not text.
    expect(found({ exclude: '.ad' })).toEqual([['item', 18]])
  })

  it('keeps an element whose letters are all in parts that are not rendered', () => {
    // Whether a part is rendered is decided when the geometry is measured,
    // where the element starts with none of its letters rendered.
    page('<article><ul><li id="faq"><div hidden>The answer.</div></li></ul></article>')
    const [faq] = find().texts
    expect([faq?.node.id, faq?.allLetters, faq?.letters]).toEqual(['faq', 9, 0])
  })

  it('keeps only the outermost of elements that contain one another', () => {
    page(`
      <article>
        <ul><li id="item"><p id="inner">Nested text</p> and more</li></ul>
        <blockquote id="quote"><p>One</p><p>Two</p></blockquote>
        <p id="after">After</p>
      </article>`)
    expect(found()).toEqual([
      ['item', 17],
      ['quote', 6],
      ['after', 5],
    ])
  })

  it('leaves out elements without letters', () => {
    page('<article><p id="text">Text</p><p> </p><p>— … —</p><p></p></article>')
    expect(found()).toEqual([['text', 4]])
  })

  it('is empty, with one warning, when there is none', () => {
    page('<article><div>Not text</div></article>')
    expect(found()).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('is empty, with one warning, when a selector is invalid', () => {
    page('<article><p>Text</p></article>')
    expect(found({ text: 'p >' })).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockClear()
    expect(found({ exclude: '::nonsense' })).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
