<script setup>
// One KPI: value (mono), status pill, delta vs previous period, target meter, sparkline.
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { fmtUParts } from '@/domain/utils.js'
import { targetText, STATUS_TXT } from '@/domain/kpis.js'
import { useUI } from '@/stores/ui.js'

const props = defineProps({
  e: { type: Object, required: true },            // useAnalysis().kpi(key)
  spark: { type: Array, default: null },          // monthly values
  size: { type: String, default: 'md' },          // md | lg
  compact: { type: Boolean, default: false },
})
const ui = useUI()
const parts = computed(() => fmtUParts(props.e.v, props.e.def.unit))
const tone = { ok: 'ok', warn: 'warn', bad: 'bad', info: 'info', na: '' }
const pct = computed(() => {
  const t = props.e.target
  if (!t || !['min', 'max'].includes(t.op) || props.e.v == null || !t.a) return null
  return t.op === 'min' ? Math.min(100, (props.e.v / t.a) * 100) : Math.min(100, (t.a / Math.max(props.e.v, 1e-9)) * 100)
})
const sparkPath = computed(() => {
  const v = (props.spark ?? []).map((x) => (x == null ? null : +x))
  const nums = v.filter((x) => x != null)
  if (nums.length < 2) return null
  const min = Math.min(...nums), max = Math.max(...nums), w = 100, h = 28
  const pts = v.map((x, i) => (x == null ? null : [(i / (v.length - 1)) * w, h - ((x - min) / (max - min || 1)) * (h - 4) - 2])).filter(Boolean)
  return 'M' + pts.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join(' L')
})
const id = computed(() => `kpi:${props.e.key}`)
function drag(ev) {
  ev.dataTransfer.setData('application/x-kibo', JSON.stringify({ kind: 'kpi', id: id.value, title: props.e.def.label, data: { key: props.e.key, value: props.e.v, previous: props.e.p, status: props.e.status, target: targetText(props.e.target, props.e.def.unit), series: props.spark } }))
}
function ask() {
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', { detail: { kind: 'kpi', id: id.value, title: props.e.def.label, data: { key: props.e.key, value: props.e.v, previous: props.e.p, status: props.e.status }, prompt: `Explique l’évolution de « ${props.e.def.label} » et ce qui la fait bouger.` } }))
}
</script>

<template>
  <article class="kt" :class="[`kt--${size}`, { 'is-hl': ui.highlight === id, 'kt--compact': compact }]" :data-focus-id="id" draggable="true" @dragstart="drag">
    <header class="kt__head">
      <p class="kt__label" :title="e.def.label">{{ e.def.label }}</p>
      <button class="kt__ai" aria-label="Demander à l’IA" @click="ask"><Icon name="sparkle" :size="13" /></button>
    </header>
    <div class="kt__val">
      <span class="kpi-value" :class="size === 'lg' ? 'kpi-value--xl' : compact ? 'kpi-value--sm' : 'kpi-value--md'">{{ parts[0] }}<span v-if="parts[1]" class="kpi-unit">{{ parts[1] }}</span></span>
      <svg v-if="sparkPath && !compact" class="kt__spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
        <path :d="sparkPath" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linecap="round" />
      </svg>
    </div>
    <div class="kt__meta">
      <span v-if="e.delta && !e.delta.isNew" class="delta" :class="e.delta.good === true ? 'delta--up' : e.delta.good === false ? 'delta--down' : 'delta--flat'">{{ e.delta.arrow }} {{ e.delta.text }}</span>
      <span v-else-if="e.delta?.isNew" class="delta delta--flat">nouveau</span>
      <span class="pill" :class="tone[e.status] && `pill--${tone[e.status]}`">{{ STATUS_TXT[e.status] }}</span>
    </div>
    <div v-if="pct !== null && !compact" class="kt__target">
      <div class="meter"><div class="meter__fill" :class="{ 'meter__fill--hatch': e.status !== 'ok' }" :style="{ width: pct + '%' }" /></div>
      <span class="kt__tt">Cible {{ targetText(e.target, e.def.unit) }}</span>
    </div>
    <p v-else-if="!compact" class="kt__tt">Cible {{ targetText(e.target, e.def.unit) }}</p>
  </article>
</template>

<style scoped>
.kt { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: var(--sp-4) var(--sp-5); display: flex; flex-direction: column; gap: 10px; min-width: 0; cursor: grab; transition: border-color var(--d-2), background var(--d-3); }
.kt:hover { border-color: var(--line-3); }
.kt.is-hl { border-color: var(--accent); background: color-mix(in oklab, var(--accent-soft) 50%, white); }
.kt--compact { padding: var(--sp-3) var(--sp-4); gap: 6px; }
.kt__head { display: flex; align-items: flex-start; gap: 8px; }
.kt__label { flex: 1; min-width: 0; font-size: var(--t-label); color: var(--text-2); line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kt--compact .kt__label { min-height: 2.6em; }
.kt__ai { width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; color: var(--text-4); opacity: 0; transition: opacity var(--d-2), background var(--d-2), color var(--d-2); }
.kt:hover .kt__ai, .kt__ai:focus-visible { opacity: 1; }
.kt__ai:hover { background: var(--accent-soft); color: var(--accent-ink); }
.kt__val { display: flex; align-items: flex-end; gap: 12px; justify-content: space-between; }
.kt__spark { width: 84px; min-width: 40px; height: 28px; color: var(--accent); flex: 0 1 84px; }
.kt__meta { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.kt__target { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
.kt__target .meter { height: 6px; }
.kt__tt { font-size: var(--t-xs); color: var(--text-4); }
</style>
