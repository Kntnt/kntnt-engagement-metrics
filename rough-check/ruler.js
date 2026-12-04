// The rough check's ruler (#31). With `?ruler` in the address, it draws two
// lines across the window that the reader drags to where they start and
// stop reading before they scroll, and shows both as shares of the window's
// height, to compare with the reading zone. It only draws: it never touches
// the page's text or the measurer.
;(() => {
  if (!new URLSearchParams(location.search).has('ruler')) return

  const words = {
    sv: {
      top: 'Börjar',
      bottom: 'Slutar',
      window: 'fönstret',
      copy: 'Kopiera',
      copied: 'Kopierat',
    },
    en: { top: 'Starts', bottom: 'Ends', window: 'window', copy: 'Copy', copied: 'Copied' },
  }
  const t = document.documentElement.lang === 'sv' ? words.sv : words.en

  // Start from the default zone, from 10 % to 80 % of the window's height,
  // so the reader sees where it lies before moving the lines.
  const at = { top: 0.1, bottom: 0.8 }
  const percent = (share) => `${Math.round(share * 100)} %`
  const make = (tag, className, text) => {
    const node = document.createElement(tag)
    node.className = className
    if (text) node.textContent = text
    return node
  }

  const band = make('div', 'ruler-band')
  const lines = {
    top: make('div', 'ruler-line'),
    bottom: make('div', 'ruler-line'),
  }
  const handles = {
    top: make('div', 'ruler-handle'),
    bottom: make('div', 'ruler-handle'),
  }
  const readout = make('span', 'ruler-readout')
  const copy = make('button', 'ruler-copy', t.copy)
  copy.type = 'button'
  const fallback = make('textarea', 'ruler-fallback')
  fallback.readOnly = true
  fallback.hidden = true
  const panel = make('div', 'ruler-panel')
  panel.append(readout, copy, fallback)

  const render = () => {
    const height = innerHeight
    for (const key of ['top', 'bottom']) {
      lines[key].style.top = `${at[key] * height}px`
      handles[key].style.top = `${at[key] * height}px`
      handles[key].textContent = `${t[key]} ${percent(at[key])}`
    }
    band.style.top = `${at.top * height}px`
    band.style.height = `${(at.bottom - at.top) * height}px`
    readout.textContent = `${t.top} ${percent(at.top)} · ${t.bottom} ${percent(at.bottom)} · ${t.window} ${innerWidth}×${height} px`
  }

  // Each handle is dragged with any pointer. Only the handle takes the
  // pointer, so the text can still be scrolled everywhere else.
  for (const key of ['top', 'bottom']) {
    const handle = handles[key]
    handle.addEventListener('pointerdown', (event) => {
      handle.setPointerCapture(event.pointerId)
      event.preventDefault()
    })
    handle.addEventListener('pointermove', (event) => {
      if (!handle.hasPointerCapture(event.pointerId)) return
      const share = Math.min(1, Math.max(0, event.clientY / innerHeight))
      // The top line stays above the bottom one.
      at[key] = key === 'top' ? Math.min(share, at.bottom - 0.02) : Math.max(share, at.top + 0.02)
      render()
    })
  }

  copy.addEventListener('click', async () => {
    const text = JSON.stringify({
      page: location.pathname.split('/').pop(),
      window: [innerWidth, innerHeight],
      top: Math.round(at.top * 1000) / 1000,
      bottom: Math.round(at.bottom * 1000) / 1000,
    })
    try {
      await navigator.clipboard.writeText(text)
      copy.textContent = t.copied
    } catch {
      fallback.value = text
      fallback.hidden = false
      fallback.select()
    }
  })

  addEventListener('resize', render, { passive: true })
  const ruler = make('div', 'ruler')
  ruler.append(band, lines.top, lines.bottom, handles.top, handles.bottom, panel)
  document.body.append(ruler)
  render()
})()
