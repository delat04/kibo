<script setup>
// A chart the agent can see: registered in the UI store, draggable onto the AI dock,
// with an "Insight IA" button that hands its data to the agent.
import { computed, onMounted, onBeforeUnmount, watch } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { useUI } from '@/stores/ui.js'
import { baseOptions, merge } from '@/lib/chartTheme.js'

const props = defineProps({
  id: { type: String, required: true },
  title: { type: String, required: true },
  sub: { type: String, default: '' },
  type: { type: String, default: 'line' },
  series: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  unit: { type: String, default: 'n' },
  options: { type: Object, default: () => ({}) },
  height: { type: [Number, String], default: 260 },
  kpis: { type: Array, default: () => [] },
  colors: { type: Array, default: undefined },
  stacked: { type: Boolean, default: false },
  horizontal: { type: Boolean, default: false },
})
const ui = useUI()
const opts = computed(() => merge(baseOptions({ type: props.type, unit: props.unit, categories: props.categories, stacked: props.stacked, horizontal: props.horizontal, ...(props.colors ? { colors: props.colors } : {}) }), props.options))
const empty = computed(() => !props.series.length || props.series.every((s) => (Array.isArray(s?.data) ? s.data.every((v) => v === null || (typeof v === 'object' && v?.y === null)) : s === null)))

/** Compact, model-friendly copy of what the chart shows. */
function payload() {
  const cats = props.categories
  const data = Array.isArray(props.series[0]) || typeof props.series[0] === 'number'
    ? { labels: props.options?.labels ?? cats, values: props.series }
    : { categories: cats, series: props.series.map((s) => ({ name: s.name, data: (s.data ?? []).slice(0, 40) })) }
  return { kind: 'chart', id: props.id, title: props.title, data: { subtitle: props.sub, unit: props.unit, kpis: props.kpis, page: ui.route.name, ...data } }
}
function onDragStart(e) {
  e.dataTransfer.setData('application/x-kibo', JSON.stringify(payload()))
  e.dataTransfer.effectAllowed = 'copy'
  ui.dragging = props.id
}
function insight() {
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', { detail: { ...payload(), prompt: `Analyse le graphique « ${props.title} » : ce qu’il montre, les points saillants et ce qu’il faut faire.` } }))
}
const register = () => ui.registerChart({ id: props.id, title: props.title, kind: props.type, kpis: props.kpis })
onMounted(register)
watch(() => props.title, register)
onBeforeUnmount(() => ui.unregisterChart(props.id))
</script>

<template>
  <section class="card cc" :class="{ 'is-hl': ui.highlight === id }" :data-focus-id="id">
    <header class="card__head cc__head" draggable="true" @dragstart="onDragStart" @dragend="ui.dragging = null" title="Glissez ce graphique vers l’assistant IA">
      <Icon name="grip" class="cc__grip" />
      <div class="cc__t">
        <h3 class="card__title">{{ title }}</h3>
        <p v-if="sub" class="card__sub">{{ sub }}</p>
      </div>
      <div class="card__actions">
        <slot name="actions" />
        <button class="btn btn--sm btn--ghost cc__ai" @click="insight" aria-label="Insight IA sur ce graphique"><Icon name="sparkle" /> Insight</button>
      </div>
    </header>
    <slot name="top" />
    <div v-if="empty" class="cc__empty" :style="{ height: typeof height === 'number' ? height + 'px' : height }">
      <Icon name="chart" :size="20" /><span>Pas de données pour ces filtres</span>
    </div>
    <apexchart v-else :type="type" :height="height" :options="opts" :series="series" />
    <slot />
  </section>
</template>

<style scoped>
.cc { display: flex; flex-direction: column; transition: background var(--d-3), border-color var(--d-3); }
.cc.is-hl { border-color: var(--accent); background: color-mix(in oklab, var(--accent-soft) 50%, white); }
.cc__head { cursor: grab; margin-bottom: var(--sp-2); }
.cc__head:active { cursor: grabbing; }
.cc__grip { color: var(--text-4); margin-top: 3px; opacity: 0; transition: opacity var(--d-2); }
.cc:hover .cc__grip { opacity: 1; }
.cc__t { min-width: 0; flex: 1; }
.cc__ai { color: var(--accent-ink); }
.cc__ai:hover { background: var(--accent-soft); }
.cc__empty { display: grid; place-content: center; justify-items: center; gap: 8px; color: var(--text-4); font-size: var(--t-label); background: var(--surface-2); border-radius: var(--r-md); }
</style>
