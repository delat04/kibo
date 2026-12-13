<script setup>
// Category tabs → KPI tiles → selected KPI deep-dive (trend, breakdown, matrix).
import { computed, ref, watch } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import KpiTile from './KpiTile.vue'
import ChartCard from './ChartCard.vue'
import { useAnalysis } from '@/composables/useAnalysis.js'
import { KPIS, KPI, CATS, targetText, formulaText } from '@/domain/kpis.js'
import { fmtU, isNum } from '@/domain/utils.js'

const props = defineProps({ scope: { type: String, required: true }, cats: { type: Array, required: true } })
const A = useAnalysis()
const cat = ref(props.cats[0])
const keysOf = (c) => KPIS.filter((k) => k.scope === props.scope && k.cat === c).map((k) => k.key)
const keys = computed(() => keysOf(cat.value))
const selected = ref(keys.value[0])
watch(cat, () => { selected.value = keys.value[0] })
const tiles = computed(() => keys.value.map((k) => A.kpi(k)))
const sel = computed(() => A.kpi(selected.value))
const dims = computed(() => (props.scope === 'social' ? [['entity', 'Entité'], ['network', 'Réseau'], ['member', 'Membre']] : [['entity', 'Entité'], ['member', 'Membre']]))
const dim = ref('entity')

const trend = computed(() => { const s = A.series(selected.value, { all: true }); return { cats: s.labels, series: [{ name: KPI[selected.value].label, data: s.values }] } })
const brk = computed(() => { const rows = A.by(selected.value, dim.value, { sort: 'desc' }).slice(0, 12); return { cats: rows.map((r) => r.value), series: [{ name: KPI[selected.value].label, data: rows.map((r) => r.v) }] } })
const matrix = computed(() => (props.scope === 'social' ? A.by2(selected.value, 'entity', 'network') : null))
const mMax = computed(() => { if (!matrix.value) return 1; let m = 0; for (const r of matrix.value.rows) for (const c of matrix.value.cols) { const v = matrix.value.cells[r][c]; if (isNum(v)) m = Math.max(m, v) } return m || 1 })
const heat = (v) => (isNum(v) ? `color-mix(in oklab, var(--taupe) ${Math.round((v / mMax.value) * 70) + 6}%, white)` : 'transparent')
</script>

<template>
  <div class="kx">
    <div class="seg kx__cats" v-glide role="tablist">
      <button v-for="c in cats" :key="c" :class="{ 'is-on': cat === c }" role="tab" :aria-selected="cat === c" @click="cat = c">{{ CATS[c] }}</button>
    </div>

    <div class="kx__tiles">
      <button v-for="e in tiles" :key="e.key" class="kx__tile" :class="{ 'is-sel': selected === e.key }" @click="selected = e.key" :aria-pressed="selected === e.key">
        <KpiTile :e="e" compact />
      </button>
    </div>

    <section class="card kx__def">
      <div class="kx__def-main">
        <p class="eyebrow">{{ CATS[sel.def.cat] }}</p>
        <h3>{{ sel.def.label }}</h3>
        <p class="muted kx__formula">{{ formulaText(sel.def, sel.s, true) }}</p>
      </div>
      <div class="kx__def-num">
        <span class="kpi-value kpi-value--md">{{ fmtU(sel.v, sel.def.unit) }}</span>
        <span class="dim" style="font-size: var(--t-xs)">Cible {{ targetText(sel.target, sel.def.unit) }} · {{ sel.n }} fiche(s)</span>
      </div>
    </section>

    <div class="kx__grid">
      <ChartCard :id="`kx-${scope}-trend`" :title="`${sel.def.label} par mois`" sub="Toutes les périodes, filtres appliqués" type="area" :unit="sel.def.unit" :categories="trend.cats" :series="trend.series" :kpis="[selected]"
        :options="sel.target?.a && ['min', 'max'].includes(sel.target.op) ? { annotations: { yaxis: [{ y: sel.target.a, borderColor: '#591424', strokeDashArray: 4, label: { text: 'Cible', borderWidth: 0, style: { background: '#591424', color: '#fff', fontSize: '10px' } } }] } } : {}" />
      <ChartCard :id="`kx-${scope}-brk`" :title="`${sel.def.label} par ${dims.find((d) => d[0] === dim)[1].toLowerCase()}`" sub="Période filtrée" type="bar" horizontal :unit="sel.def.unit" :categories="brk.cats" :series="brk.series" :kpis="[selected]" :height="Math.max(220, brk.cats.length * 30)">
        <template #actions>
          <div class="seg" v-glide>
            <button v-for="[d, l] in dims" :key="d" :class="{ 'is-on': dim === d }" @click="dim = d">{{ l }}</button>
          </div>
        </template>
      </ChartCard>
    </div>

    <section v-if="matrix && matrix.rows.length" class="card">
      <header class="card__head"><div><h3 class="card__title">Matrice entité × réseau</h3><p class="card__sub">{{ sel.def.label }}, période filtrée</p></div></header>
      <div class="table-wrap" style="border: 0">
        <table class="table kx__matrix">
          <thead><tr><th>Entité</th><th v-for="c in matrix.cols" :key="c" class="r">{{ c }}</th></tr></thead>
          <tbody>
            <tr v-for="r in matrix.rows" :key="r">
              <td>{{ r }}</td>
              <td v-for="c in matrix.cols" :key="c" class="r num" :style="{ background: heat(matrix.cells[r][c]) }">{{ fmtU(matrix.cells[r][c], sel.def.unit) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.kx { display: flex; flex-direction: column; gap: var(--sp-4); }
.kx__cats { align-self: flex-start; flex-wrap: wrap; max-width: 100%; overflow-x: auto; }
.kx__tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: var(--sp-3); }
.kx__tile { text-align: left; border-radius: var(--r-lg); padding: 0; }
.kx__tile :deep(.kt) { height: 100%; }
.kx__tile.is-sel :deep(.kt) { border-color: var(--ink); }
.kx__def { display: flex; gap: var(--sp-6); align-items: center; justify-content: space-between; flex-wrap: wrap; }
.kx__def-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.kx__formula { font-family: var(--mono); font-weight: 300; font-size: var(--t-label); }
.kx__def-num { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.kx__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
.kx__matrix td, .kx__matrix th { white-space: nowrap; }
@container main (max-width: 680px) { .kx__grid { grid-template-columns: 1fr; } }
</style>
