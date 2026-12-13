// v-glide: positions the sliding thumb of a .seg group under its active button.
function place(el) {
  const on = el.querySelector('.is-on')
  if (!on) { el.style.setProperty('--gw', '0px'); return }
  el.style.setProperty('--gx', on.offsetLeft + 'px')
  el.style.setProperty('--gw', on.offsetWidth + 'px')
}
export const glide = {
  mounted(el) { place(el); el._ro = new ResizeObserver(() => place(el)); el._ro.observe(el) },
  updated(el) { requestAnimationFrame(() => place(el)) },
  unmounted(el) { el._ro?.disconnect() },
}
