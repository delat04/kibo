// Reactive bridge between the KPI engine and pages: everything recomputes when data or filters change.
import { computed } from 'vue'
import { useData } from '@/stores/data.js'
import { useFilters } from '@/stores/filters.js'
import { selectionContext, evaluateKpi, monthlySeries, breakdown, breakdown2, scoreFor, targetKeys, effectiveMember, filterRecords } from '@/domain/aggregate.js'
import { KPI } from '@/domain/kpis.js'
import { mShort } from '@/domain/fields.js'

export function useAnalysis() {
  const data = useData(), filters = useFilters()
  const sel = computed(() => selectionContext(data.records, filters.value))
  const ctx = computed(() => ({ ...data.targetCtx, member: effectiveMember(filters.value) }))
  const opts = computed(() => ({ derive: data.derive }))

  const recsOf = (scope) => (scope === 'design' ? sel.value.des : sel.value.soc)
  const prevOf = (scope) => (scope === 'design' ? sel.value.desPrev : sel.value.socPrev)

  /** Full evaluation of one KPI on the current selection. */
  const kpi = (key) => {
    const k = KPI[key]
    return { ...evaluateKpi(key, recsOf(k.scope), prevOf(k.scope), ctx.value, opts.value), def: k }
  }
  /** Monthly series over the period in scope (or all months). */
  const series = (key, { all = false } = {}) => {
    const k = KPI[key]
    const months = all ? data.months : sel.value.pm
    const base = { ...filters.value, months: null, type: k.scope }
    return { months, labels: months.map(mShort), values: monthlySeries(key, filterRecords(data.records, base), months, {}, opts.value) }
  }
  const by = (key, dim, o = {}) => breakdown(key, recsOf(KPI[key].scope), dim, { skipNull: true, ...o }, opts.value)
  const by2 = (key, rowDim, colDim) => breakdown2(key, recsOf(KPI[key].scope), rowDim, colDim, {}, opts.value)
  const score = computed(() => scoreFor(targetKeys(ctx.value), [...sel.value.soc, ...sel.value.des], sel.value.socPrev || sel.value.desPrev ? [...(sel.value.socPrev ?? []), ...(sel.value.desPrev ?? [])] : null, ctx.value, opts.value))
  const periodLabel = computed(() => {
    const pm = sel.value.pm
    if (!pm.length) return 'Aucune donnée'
    return pm.length === 1 ? mShort(pm[0]) : `${mShort(pm[0])} → ${mShort(pm[pm.length - 1])}`
  })
  const prevLabel = computed(() => {
    const p = sel.value.prev
    return p.length ? (p.length === 1 ? mShort(p[0]) : `${mShort(p[0])} → ${mShort(p[p.length - 1])}`) : ''
  })
  return { data, filters, sel, ctx, kpi, series, by, by2, score, periodLabel, prevLabel }
}
