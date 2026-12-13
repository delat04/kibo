<script setup>
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import FilterBar from '@/components/layout/FilterBar.vue'
import KpiTile from '@/components/charts/KpiTile.vue'
import ChartCard from '@/components/charts/ChartCard.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAnalysis } from '@/composables/useAnalysis.js'
import { useUI } from '@/stores/ui.js'
import { evaluateKpi, filterRecords, monthlySeries, breakdown, prevPeriod } from '@/domain/aggregate.js'
import { KPI } from '@/domain/kpis.js'
import { mShort } from '@/domain/fields.js'
import { NET_COLORS } from '@/lib/chartTheme.js'

const A = useAnalysis(), route = useRoute(), router = useRouter(), ui = useUI()
const entity = computed(() => route.params.name || A.data.entities[0])
watch(entity, (e) => { ui.selection = e ? { kind: 'entity', entity: e } : null }, { immediate: true })

const base = computed(() => ({ ...A.filters.value, entities: [entity.value] }))
const recs = computed(() => filterRecords(A.data.records, base.value))
const prevM = computed(() => prevPeriod(A.filters.months))
const prev = computed(() => (prevM.value.length ? filterRecords(A.data.records, { ...base.value, months: prevM.value }) : null))
const KEYS = ['followers', 'growth', 'reach', 'engagement', 'ctr', 'posts', 'd_visuals', 'd_onTime']
const tiles = computed(() => KEYS.map((k) => ({ ...evaluateKpi(k, recs.value, prev.value, A.data.targetCtx, { derive: A.data.derive }), def: KPI[k] })))
const trend = computed(() => {
  const months = A.data.months, all = filterRecords(A.data.records, { ...base.value, months: null })
  return { cats: months.map(mShort), series: [{ name: 'Portée', data: monthlySeries('reach', all, months) }, { name: 'Interactions', data: monthlySeries('interactions', all, months) }] }
})
const byNet = computed(() => { const rows = breakdown('engagement', recs.value.filter((r) => r.type === 'social'), 'network', { skipNull: true }); return { cats: rows.map((r) => r.value), series: [{ name: 'Engagement', data: rows.map((r) => r.v) }] } })
</script>

<template>
  <div class="ent">
    <FilterBar :dims="['months', 'networks', 'members']">
      <select class="select" style="width: 220px; height: 30px; font-size: var(--t-label)" :value="entity" aria-label="Entité" @change="router.push({ name: 'entity', params: { name: $event.target.value } })">
        <option v-for="e in A.data.entities" :key="e" :value="e">{{ e }}</option>
      </select>
    </FilterBar>
    <EmptyState v-if="!recs.length" icon="entity" :title="`Aucune fiche pour ${entity ?? 'cette entité'}`" text="Changez de période ou d’entité." />
    <template v-else>
      <div class="ent__tiles"><KpiTile v-for="e in tiles" :key="e.key" :e="e" /></div>
      <div class="ent__grid">
        <ChartCard id="ent-trend" :title="`${entity} · portée et interactions`" sub="Par mois" type="area" :categories="trend.cats" :series="trend.series" :kpis="['reach', 'interactions']" />
        <ChartCard id="ent-net" title="Engagement par réseau" sub="Période filtrée" type="bar" unit="pct" :categories="byNet.cats" :series="byNet.series" :colors="byNet.cats.map((c) => NET_COLORS[c] ?? '#97865c')" :options="{ plotOptions: { bar: { distributed: true } }, legend: { show: false } }" :kpis="['engagement']" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.ent { display: flex; flex-direction: column; gap: var(--sp-4); }
.ent__tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-3); }
.ent__grid { display: grid; grid-template-columns: 2fr 1fr; gap: var(--sp-4); }
@container main (max-width: 840px) { .ent__tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ent__grid { grid-template-columns: 1fr; } }
</style>
