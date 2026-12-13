// Inline SVG charts of the KIBO report template (port of repSvgGrouped / repSvgStacked / repSvgPie,
// repWaves, repArrow). SVG renders identically on screen and in the printed PDF.
import { esc } from '@/domain/report.js'
import { fmt0, fmt1 } from '@/domain/utils.js'

const rsum = (a) => a.reduce((x, y) => x + y, 0)
const pcF = (v) => fmt0(Math.round(v * 100)) + ' %'
const F = "font-family=\"inherit\""

/** Axis maximum so that 4 intervals land on "nice" numbers. */
function nice(v) {
  if (v <= 0) return 4
  const raw = v / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
  return Math.max(step, v > 4 ? 1 : 0.25) * 4
}
const rtop = (x, y, w, h, r) => { if (h <= 0) return ''; r = Math.min(r, w / 2, h); return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z` }
function wrap(s, n) { const w = String(s).split(' '), L = []; let c = ''; for (const x of w) { if ((c + ' ' + x).trim().length > n && c) { L.push(c); c = x } else c = (c + ' ' + x).trim() } if (c) L.push(c); return L.slice(0, 3) }

/** Grouped bars: cats × series. */
export function svgGrouped({ cats, series, w = 900, h = 380, radius = 3, labels = false, barMax = 30 }) {
  const m = { l: 62, r: 10, t: 16, b: 38 }, pw = w - m.l - m.r, ph = h - m.t - m.b
  const max = nice(Math.max(1, ...series.flatMap((s) => s.values)))
  let g = '';
  [0, 1, 2, 3, 4].forEach((i) => { const t = max * i / 4, y = m.t + ph - (t / max) * ph; g += `<line x1="${m.l}" x2="${w - m.r}" y1="${y}" y2="${y}" stroke="${i === 0 ? '#8d8d8d' : '#d0d0d0'}"/><text x="${m.l - 10}" y="${y + 4}" text-anchor="end" font-size="12" fill="#222">${fmt0(t)}</text>` })
  const gw = pw / cats.length, bw = Math.max(4, Math.min(barMax, gw * 0.8 / series.length - 2))
  cats.forEach((c, ci) => {
    const x0 = m.l + ci * gw + (gw - series.length * (bw + 2) + 2) / 2
    series.forEach((s, si) => {
      const v = s.values[ci], bh = (v / max) * ph, x = x0 + si * (bw + 2), y = m.t + ph - bh
      if (v > 0) {
        g += `<path d="${rtop(x, y, bw, bh, radius)}" fill="${s.color}"><title>${esc(s.name)} · ${esc(c)} : ${fmt0(v)}</title></path>`
        if (labels) g += bh > 24 ? `<text x="${x + bw / 2}" y="${y + bh / 2 + 4}" text-anchor="middle" font-size="13" fill="#fff">${fmt0(v)}</text>` : `<text x="${x + bw / 2}" y="${y - 5}" text-anchor="middle" font-size="12" fill="#111">${fmt0(v)}</text>`
      }
    })
    const lines = wrap(c, Math.max(8, Math.floor(gw / 7)))
    g += `<text x="${m.l + ci * gw + gw / 2}" y="${h - 22 - (lines.length - 1) * 7}" text-anchor="middle" font-size="12.5" fill="#111">${lines.map((l, i) => `<tspan x="${m.l + ci * gw + gw / 2}" dy="${i ? 14 : 0}">${esc(l)}</tspan>`).join('')}</text>`
  })
  return `<svg class="rp-svg" viewBox="0 0 ${w} ${h}" ${F} xmlns="http://www.w3.org/2000/svg">${g}</svg>`
}

/** Stacked bars: cats (entities) × stacks (networks). */
export function svgStacked({ cats, stacks, w = 900, h = 400 }) {
  const m = { l: 62, r: 10, t: 16, b: 64 }, pw = w - m.l - m.r, ph = h - m.t - m.b
  const totals = cats.map((c, i) => rsum(stacks.map((s) => s.values[i]))), max = nice(Math.max(1, ...totals))
  let g = '';
  [0, 1, 2, 3, 4, 5].forEach((i) => { const t = max * i / 5, y = m.t + ph - (t / max) * ph; g += `<line x1="${m.l}" x2="${w - m.r}" y1="${y}" y2="${y}" stroke="${i === 0 ? '#8d8d8d' : '#d0d0d0'}"/><text x="${m.l - 10}" y="${y + 4}" text-anchor="end" font-size="12" fill="#222">${fmt1(t)}</text>` })
  const gw = pw / cats.length, bw = Math.min(70, gw * 0.62)
  cats.forEach((c, ci) => {
    const x = m.l + ci * gw + (gw - bw) / 2; let y = m.t + ph
    const nz = stacks.map((s, i) => i).filter((i) => stacks[i].values[ci] > 0), topI = nz.at(-1)
    stacks.forEach((s, si) => {
      const v = s.values[ci]; if (v <= 0) return
      const sh = (v / max) * ph; y -= sh
      g += si === topI ? `<path d="${rtop(x, y, bw, sh, 7)}" fill="${s.color}"><title>${esc(s.name)} · ${esc(c)} : ${fmt1(v)}</title></path>` : `<rect x="${x}" y="${y}" width="${bw}" height="${sh}" fill="${s.color}"><title>${esc(s.name)} · ${esc(c)} : ${fmt1(v)}</title></rect>`
    })
    const lines = wrap(c, Math.max(8, Math.floor(gw / 6.5)))
    g += `<text x="${x + bw / 2}" y="${h - 44}" text-anchor="middle" font-size="12" fill="#111">${lines.map((l, i) => `<tspan x="${x + bw / 2}" dy="${i ? 13 : 0}">${esc(l)}</tspan>`).join('')}</text>`
  })
  return `<svg class="rp-svg" viewBox="0 0 ${w} ${h}" ${F} xmlns="http://www.w3.org/2000/svg">${g}</svg>`
}

/** Pie / donut. */
export function svgPie({ slices, size = 400, donut = false, showName = true }) {
  const tot = rsum(slices.map((s) => s.value)); if (!tot) return ''
  const cx = size / 2, cy = size / 2, r = size * 0.31, ri = donut ? r * 0.52 : 0
  let a0 = -Math.PI / 2, g = ''
  const pt = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]
  slices.forEach((s) => {
    if (s.value <= 0) return
    const a1 = a0 + (s.value / tot) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0, [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r)
    let d
    if (s.value / tot > 0.9999) d = donut ? `M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z M${cx - ri},${cy} A${ri},${ri} 0 1 0 ${cx + ri},${cy} A${ri},${ri} 0 1 0 ${cx - ri},${cy} Z` : `M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z`
    else if (donut) { const [xi0, yi0] = pt(a0, ri), [xi1, yi1] = pt(a1, ri); d = `M${x0},${y0} A${r},${r} 0 ${large} 1 ${x1},${y1} L${xi1},${yi1} A${ri},${ri} 0 ${large} 0 ${xi0},${yi0} Z` }
    else d = `M${cx},${cy} L${x0},${y0} A${r},${r} 0 ${large} 1 ${x1},${y1} Z`
    g += `<path d="${d}" fill="${s.color}" fill-rule="evenodd"><title>${esc(s.name)} : ${fmt0(s.value)} (${pcF(s.value / tot)})</title></path>`
    const am = (a0 + a1) / 2, p = s.value / tot
    if (p >= 0.035) {
      const [lx, ly] = pt(am, r * 1.2), right = Math.cos(am) >= 0, anchor = right ? 'start' : 'end', off = right ? 4 : -4
      g += `<text x="${lx + off}" y="${ly}" text-anchor="${anchor}" font-size="12" fill="#111">${showName ? `<tspan x="${lx + off}">${esc(wrap(s.name, 16)[0])}</tspan><tspan x="${lx + off}" dy="14">${pcF(p)}</tspan>` : `<tspan x="${lx + off}">${pcF(p)}</tspan>`}</text>`
    }
    a0 = a1
  })
  return `<svg class="rp-svg" viewBox="0 0 ${size} ${size}" ${F} xmlns="http://www.w3.org/2000/svg">${g}</svg>`
}

/** Chart spec (from reportSlides) → SVG string. */
export function chartSvg(spec) {
  if (!spec) return ''
  if (spec.type === 'grouped') return svgGrouped(spec)
  if (spec.type === 'stacked') return svgStacked(spec)
  if (spec.type === 'pie') return svgPie(spec)
  return ''
}

/** Gold contour lines (cover). */
export function svgWaves() {
  const cl = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1))).join('')
  const st = 'fill="none" stroke="#b7a57b" stroke-width="1.15" stroke-linecap="round"'
  const a = cl(12, (t) => `<path d="M${935 + 76 * t},-6 C${943 + 62 * t},${88 + 22 * t} ${1055 + 14 * t},${138 - 8 * t} ${1118},${126 - 12 * t} S${1255 - 28 * t},${78} ${1290 - 6 * t},-6" ${st}/>`)
  const b = cl(14, (t) => `<path d="M${1290},${268 + 40 * t} C${1215 - 10 * t},${322 + 30 * t} ${1150 + 20 * t},${420 + 20 * t} ${1190 + 30 * t},${500 + 10 * t} S${1255},${575 + 30 * t} ${1290},${590 + 40 * t}" ${st}/>`)
  const c = cl(16, (t) => `<path d="M-6,${505 + 40 * t} C${70 + 10 * t},${540 + 40 * t} ${130 + 20 * t},${640 + 20 * t} ${215 + 40 * t},${650 - 6 * t} S${330 + 40 * t},${575 + 20 * t} ${420 + 20 * t},${640 + 30 * t} S${450 + 10 * t},${710} ${430 + 20 * t},${726}" ${st}/>`)
  return `<svg class="rp-waves" viewBox="0 0 1280 720" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">${a}${b}${c}</svg>`
}
export const svgArrow = '<svg class="rp-arrow" viewBox="0 0 60 44" xmlns="http://www.w3.org/2000/svg"><path d="M4 22 H50" stroke="#b7a57b" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M34 4 C40 14 48 19 56 22 C48 25 40 30 34 40" stroke="#b7a57b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>'
/** Icon of each metric shown in the action row of a "best post" card. */
export const postMetricIcons = {
  likes: '<svg viewBox="0 0 24 24"><path fill="#e0344b" d="M12 21s-7.5-4.6-9.6-9.2C.8 8.3 3 4.5 6.7 4.5c2 0 3.5 1.1 5.3 3 1.8-1.9 3.3-3 5.3-3 3.7 0 5.9 3.8 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>',
  comments: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#111" stroke-width="2"/></svg>',
  shares: '<svg viewBox="0 0 24 24"><path d="M3 11 21 3l-6 18-3-7z" fill="none" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>',
  saves: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z" fill="none" stroke="#111" stroke-width="2"/></svg>',
}
/** Action icons under a "best post" card (heart, comment, share, bookmark). */
export const svgPostIcons ='<svg viewBox="0 0 24 24"><path fill="#e0344b" d="M12 21s-7.5-4.6-9.6-9.2C.8 8.3 3 4.5 6.7 4.5c2 0 3.5 1.1 5.3 3 1.8-1.9 3.3-3 5.3-3 3.7 0 5.9 3.8 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#111" stroke-width="2"/></svg><svg viewBox="0 0 24 24"><path d="M3 11 21 3l-6 18-3-7z" fill="none" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg><svg class="bk" viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z" fill="none" stroke="#111" stroke-width="2"/></svg>'
