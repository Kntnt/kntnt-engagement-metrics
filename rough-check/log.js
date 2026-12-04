// The rough check's scroll log (#31). It records when and where the page
// scrolls, and when the overlay is clicked, so that a reading can be
// replayed afterwards with other settings. It only listens, passively, and
// never touches the measurer, so the measurement is the same as without it.
;(() => {
  const now = () => Math.round(performance.now())
  const log = {
    window: [innerWidth, innerHeight],
    scroll: [],
    clicks: [],
    hidden: [],
  }
  addEventListener('scroll', () => log.scroll.push([now(), Math.round(scrollY)]), { passive: true })
  // The overlay's host element: clicks inside its closed shadow root reach the
  // document retargeted to it. The first is start, the second stop.
  document.addEventListener('click', (event) => {
    if (
      event.target instanceof Element &&
      event.target.localName === 'kntnt-engagement-metrics-overlay'
    ) {
      log.clicks.push(now())
    }
  })
  document.addEventListener('visibilitychange', () =>
    log.hidden.push([now(), document.visibilityState]),
  )
  addEventListener(
    'resize',
    () => log.scroll.push([now(), Math.round(scrollY), innerWidth, innerHeight]),
    { passive: true },
  )

  document.addEventListener('DOMContentLoaded', () => {
    // The Swedish and the English pages share this file; each page says which it is.
    const english = document.documentElement.lang === 'en'
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = english ? 'Copy the scroll log' : 'Kopiera scrolloggen'
    const fallback = document.createElement('textarea')
    fallback.hidden = true
    fallback.readOnly = true
    button.addEventListener('click', async () => {
      const text = JSON.stringify({ page: location.pathname.split('/').pop(), ...log })
      try {
        await navigator.clipboard.writeText(text)
        button.textContent = english ? 'Copied' : 'Kopierad'
      } catch {
        fallback.value = text
        fallback.hidden = false
        fallback.select()
      }
    })
    const footer = document.querySelector('footer.site .next')
    footer?.before(button, fallback)
  })
})()
