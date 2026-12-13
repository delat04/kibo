<script setup>
import { computed, ref } from 'vue'
import FilterBar from '@/components/layout/FilterBar.vue'
import ChartCard from '@/components/charts/ChartCard.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAnalysis } from '@/composables/useAnalysis.js'
import { forecastKpi, lastMonthVariations, topMovers, pearson, correlationStrength } from '@/domain/trends.js'
import { filterRecords, monthlySeries } from '@/domain/aggregate.js'
import { KPI, KPIS } from '@/domain/kpis.js'
import { mShort } from '@/domain/fields.js'
import { fmtU, fmt1, fmt2, isNum } from '@/domain/utils.js'

const A = useAnalysis()
const dimsOnly = computed(() => ({ ...A.filters.value, months: null }))
const base = computed(() => filterRecords(A.data.records, dimsOnly.value))
const fcKey = ref('followers')
const fcKeys = KPIS.filter((k) => ['followers', 'reach', 'impressions', 'interactions', 'posts', 'd_visuals', 'visits', 'leads'].includes(k.key))

const fc = computed(() => {
  const f = forecastKpi(fcKey.value, base.value, 3)
  if (!f) return null
  return { cats: [...f.months, ...f.future].map(mShort), series: [{ name: 'Réel', data: f.actual }, { name: 'Projection', data: f.projection }], next: f.forecast }
})
const movers = computed(() => {
  const r = lastMonthVariations(base.value, A.data.targetCtx, {})
  return r ? { label: mShort(r.month) + ' vs ' + mShort(r.prevMonth), rows: topMovers(r.rows) } : null
})
const corr = computed(() => {
  const months = A.data.months
  const x = monthlySeries('posts', base.value, months), y = monthlySeries('reach', base.value, months)
  const pts = x.map((v, i) => [v, y[i]]).filter(([a, b]) => isNum(a) && isNum(b))
  const r = pts.length >= 3 ? pearson(pts.map((p) => p[0]), pts.map((p) => p[1])) : null
  return { pts, r, strength: correlationStrength(r) }
})
</script>

<template>
  <div class="tr">
    <FilterBar :dims="['entities', 'networks', 'members']" />
    <EmptyState v-if="A.data.months.length < 2" icon="trend" title="Il faut au moins deux mois de données" text="Les projections et variations apparaissent dès que deux mois sont saisis." />
    <template v-else>
      <ChartCard v-if="fc" id="tr-forecast" :title="`Projection · ${KPI[fcKey].label}`" sub="Régression linéaire sur l’historique, 3 mois" type="line" :unit="KPI[fcKey].unit" :categories="fc.cats" :series="fc.series" :kpis="[fcKey]" :height="300"
        :options="{ stroke: { width: [2, 2], dashArray: [0, 5] }, markers: { size: [0, 3] } }">
        <template #actions>
          <select class="select" style="width: 200px; height: 30px; font-size: var(--t-label)" v-model="fcKey" aria-label="KPI projeté">
            <option v-for="k in fcKeys" :key="k.key" :value="k.key">{{ k.label }}</option>
          </select>
        </template>
        <p class="tr__next">Dans 3 mois : <span class="num">{{ fmtU(fc.next.at(-1), KPI[fcKey].unit) }}</span> au rythme actuel.</p>
      </ChartCard>

      <div class="tr__grid">
        <section class="card">
          <header class="card__head"><div><h3 class="card__title">Variations du dernier mois</h3><p class="card__sub">{{ movers?.label ?? 'Comparé au mois précédent' }}</p></div></header>
          <div v-if="movers?.rows?.length" class="table-wrap" style="border: 0">
            <table class="table">
              <thead><tr><th>KPI</th><th class="r">Précédent</th><th class="r">Actuel</th><th class="r">Variation</th></tr></thead>
              <tbody>
                <tr v-for="m in movers.rows.slice(0, 12)" :key="m.key">
                  <td>{{ KPI[m.key].label }}</td>
                  <td class="r num dim">{{ fmtU(m.p, KPI[m.key].unit) }}</td>
                  <td class="r num">{{ fmtU(m.v, KPI[m.key].unit) }}</td>
                  <td class="r"><span class="delta" :class="m.good ? 'delta--up' : 'delta--down'">{{ (m.d >= 0 ? '+' : '−') + fmt1(Math.abs(m.d)) }} %</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted" style="font-size: var(--t-label)">Pas assez de données comparables.</p>
        </section>
        <ChartCard id="tr-corr" title="Publications et portée" :sub="corr.r != null ? `Corrélation ${corr.strength} (r = ${fmt2(corr.r)})` : 'Corrélation par mois'" type="scatter" :series="[{ name: 'Mois', data: corr.pts }]" :kpis="['posts', 'reach']"
          :options="{ xaxis: { type: 'numeric', title: { text: 'Publications', style: { fontWeight: 400 } } }, markers: { size: 6 } }" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.tr { display: flex; flex-direction: column; gap: var(--sp-4); }
.tr__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
.tr__next { font-size: var(--t-label); color: var(--text-3); margin-top: 6px; }
@container main (max-width: 680px) { .tr__grid { grid-template-columns: 1fr; } }
</style>
