// "What you see is what you get" PDF export: clones the rendered deck under <body>, one slide per
// landscape A4 page (slide scaled to the page width and centred), then opens the browser print dialog.
// No server and no library: the user picks "Enregistrer au format PDF".

/** @param {HTMLElement} deckEl element containing the `.rp-frame` slides */
export function printDeck(deckEl) {
  const frames = deckEl ? [...deckEl.querySelectorAll('.rp-frame')] : []
  if (!frames.length) return false
  document.getElementById('rp-print-root')?.remove()
  const root = document.createElement('div')
  root.id = 'rp-print-root'
  for (const f of frames) {
    const page = document.createElement('div')
    page.className = 'rp-page'
    const c = f.cloneNode(true)
    c.removeAttribute('style')
    // Form controls of the post editor → plain text (a clone does not carry the live input values).
    const live = [...f.querySelectorAll('input, select')], copies = [...c.querySelectorAll('input, select')]
    copies.forEach((n, i) => {
      const src = live[i]
      if (!src || n.type === 'file' || n.closest('.rp-noprint')) { n.remove(); return }
      const span = document.createElement('span')
      span.className = (n.className ? n.className + ' ' : '') + 'rp-pv'
      if (n.tagName === 'SELECT') span.textContent = src.selectedOptions?.[0]?.textContent ?? ''
      else span.textContent = src.value === '' ? '' : (n.dataset.fmt === 'num' && isFinite(+src.value) ? (+src.value).toLocaleString('fr-FR') : src.value)
      n.replaceWith(span)
    })
    c.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'))
    c.querySelectorAll('[draggable]').forEach((n) => n.removeAttribute('draggable'))
    c.querySelectorAll('[data-ph]').forEach((n) => n.removeAttribute('data-ph'))
    c.querySelectorAll('.rp-ia, .rp-ed-dot, .rp-noprint').forEach((n) => n.remove())
    // Empty post fields print as in read-only mode: not at all.
    c.querySelectorAll('.rp-pe .rp-sec, .rp-pe .rp-m2').forEach((n) => { if (!n.querySelector('.rp-pv, .rp-mv, .rp-edit')?.textContent.trim()) n.remove() })
    c.querySelectorAll('.rp-pe .rp-pm2').forEach((n) => { if (!n.children.length) n.remove() })
    c.querySelectorAll('.is-edit, .is-moving, .is-over-file, .is-over-photo, .menu-open')
      .forEach((n) => n.classList.remove('is-edit', 'is-moving', 'is-over-file', 'is-over-photo', 'menu-open'))
    page.appendChild(c)
    root.appendChild(page)
  }
  document.body.appendChild(root)
  document.body.classList.add('rp-printing')
  let st = document.getElementById('rp-page-style')
  if (!st) { st = document.createElement('style'); st.id = 'rp-page-style'; document.head.appendChild(st) }
  st.textContent = '@page { size: A4 landscape; margin: 0; }'
  const done = () => {
    document.body.classList.remove('rp-printing')
    root.remove()
    st.textContent = ''
    window.removeEventListener('afterprint', done)
  }
  window.addEventListener('afterprint', done)
  // let images (best posts) decode before the print snapshot
  const imgs = [...root.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r })))
  Promise.race([Promise.all(imgs), new Promise((r) => setTimeout(r, 1500))]).then(() => setTimeout(() => window.print(), 60))
  return true
}
