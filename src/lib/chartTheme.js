// ApexCharts defaults matching the KIBO tokens (no shadows, hairline grid, mono numbers).
import { fmtU, UNIT, isNum } from '@/domain/utils.js'

export const SERIES = ['#040b21', '#97865c', '#591424', '#5a6684', '#b9ab82', '#a3aabb', '#6f6141', '#2f6f52']
export const NET_COLORS = { LinkedIn: '#040b21', Facebook: '#5a6684', Instagram: '#591424', TikTok: '#97865c' }

export function fmtUnit(v, unit) {
  if (!isNum(v)) return '—'
  return fmtU(v, UNIT[unit] ? unit : 'n')
}

export function baseOptions({ type = 'line', unit = 'n', colors = SERIES, stacked = false, categories = [], horizontal = false } = {}) {
  return {
    chart: {
      type, stacked, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: 'Aeonik, system-ui, sans-serif',
      foreColor: '#7b8091', animations: { enabled: true, speed: 380, animateGradually: { enabled: false } },
      dropShadow: { enabled: false }, parentHeightOffset: 0, redrawOnParentResize: true,
    },
    colors,
    stroke: { width: type === 'line' || type === 'area' ? 2 : 0, curve: 'smooth', lineCap: 'round' },
    fill: type === 'area' ? { type: 'gradient', gradient: { shadeIntensity: 0, opacityFrom: 0.18, opacityTo: 0, stops: [0, 100] } } : { opacity: 1 },
    grid: { borderColor: '#efeee9', strokeDashArray: 3, padding: { left: 6, right: 6, top: -8 }, xaxis: { lines: { show: false } } },
    dataLabels: { enabled: false },
    markers: { size: 0, hover: { size: 4 }, strokeWidth: 2, strokeColors: '#fff' },
    legend: { position: 'top', horizontalAlign: 'left', fontSize: '12px', fontWeight: 400, markers: { size: 5, shape: 'circle' }, itemMargin: { horizontal: 10 } },
    xaxis: {
      categories, axisBorder: { show: false }, axisTicks: { show: false },
      labels: { style: { fontSize: '11px', fontFamily: horizontal ? 'JetBrains Mono, monospace' : 'Aeonik, system-ui' }, ...(horizontal ? { formatter: (v) => fmtUnit(+v, unit) } : {}) },
      crosshairs: { stroke: { color: '#d4d1c6', dashArray: 3 } }, tooltip: { enabled: false },
    },
    yaxis: { labels: { style: { fontSize: '11px', fontFamily: horizontal ? 'Aeonik, system-ui' : 'JetBrains Mono, monospace' }, maxWidth: 160, formatter: (v) => (horizontal ? v : fmtUnit(v, unit)) } },
    plotOptions: { bar: { borderRadius: 5, borderRadiusApplication: 'end', columnWidth: '52%', barHeight: '62%', horizontal } },
    tooltip: { theme: 'light', style: { fontSize: '12px', fontFamily: 'Aeonik, system-ui' }, y: { formatter: (v) => fmtUnit(v, unit) }, marker: { show: true } },
    states: { hover: { filter: { type: 'darken', value: 0.92 } }, active: { filter: { type: 'none' } } },
    noData: { text: 'Pas de données pour ces filtres', style: { color: '#9a9eab', fontSize: '13px', fontFamily: 'Aeonik' } },
  }
}

/** Merge helper (shallow per top-level key, deep for a few nested objects). */
export function merge(a, b = {}) {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? { ...a[k], ...v } : v
  return out
}
