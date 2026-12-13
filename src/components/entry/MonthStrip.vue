<script setup>
// Year bar + 12-month strip (the primary way to change month on the entry page).
// Each month shows how many sheets the member has and whether they are all complete.
import { computed, ref, nextTick } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { MONTHS_SHORT, MONTHS_FR, mKey, mAdd } from '@/domain/fields.js'

const props = defineProps({
  modelValue: { type: String, required: true },      // 'YYYY-MM'
  stats: { type: Object, default: () => ({}) },      // month → { n, st: 'full' | 'partial' }
  member: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue'])
const strip = ref(null)

const Y = computed(() => +props.modelValue.slice(0, 4))
const months = computed(() => MONTHS_SHORT.map((lab, i) => {
  const m = mKey(Y.value, i + 1), s = props.stats[m]
  const n = s?.n ?? 0
  return { m, lab, n, st: s?.st ?? '', on: m === props.modelValue,
    title: `${MONTHS_FR[i]} ${Y.value} · ${n} fiche${n > 1 ? 's' : ''}${props.member ? ' de ' + props.member : ''}${s?.st === 'full' ? ' · toutes complètes' : ''}` }
}))
const yearTotal = computed(() => months.value.reduce((a, x) => a + x.n, 0))

const stepYear = (d) => emit('update:modelValue', (Y.value + d) + props.modelValue.slice(4))
function onKey(e) {
  const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
  if (!d) return
  e.preventDefault()
  emit('update:modelValue', mAdd(props.modelValue, d))
  nextTick(() => strip.value?.querySelector('.is-on')?.focus())
}
</script>

<template>
  <div class="mstrip">
    <div class="mstrip__yr">
      <button type="button" class="btn btn--icon btn--sm btn--ghost" aria-label="Année précédente" @click="stepYear(-1)"><Icon name="chevronLeft" :size="15" /></button>
      <div class="mstrip__y"><span class="num">{{ Y }}</span><span class="mstrip__yc num">{{ yearTotal || '—' }}</span></div>
      <button type="button" class="btn btn--icon btn--sm btn--ghost" aria-label="Année suivante" @click="stepYear(1)"><Icon name="chevronRight" :size="15" /></button>
    </div>
    <div ref="strip" class="mstrip__grid" role="group" :aria-label="`Mois de ${Y}`" @keydown="onKey">
      <button v-for="x in months" :key="x.m" type="button" class="mstrip__m"
              :class="{ 'is-on': x.on, 'is-full': x.st === 'full', 'is-partial': x.st === 'partial' }"
              :aria-current="x.on ? 'date' : undefined" :tabindex="x.on ? 0 : -1" :title="x.title"
              @click="emit('update:modelValue', x.m)">
        <span class="mstrip__l">{{ x.lab }}</span>
        <span class="mstrip__n num"><Icon v-if="x.st === 'full'" name="check" :size="11" />{{ x.n || '' }}</span>
      </button>
    </div>
    <div class="mstrip__end"><slot /></div>
  </div>
</template>

<style scoped>
.mstrip { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
.mstrip__yr { display: flex; align-items: center; gap: 4px; }
.mstrip__y { min-width: 56px; display: flex; flex-direction: column; align-items: center; line-height: 1.15; }
.mstrip__y .num:first-child { font-size: var(--t-md); }
.mstrip__yc { font-size: var(--t-xs); color: var(--text-4); }

.mstrip__grid { flex: 1; min-width: 300px; display: grid; grid-template-columns: repeat(12, minmax(42px, 1fr)); gap: 6px; }
.mstrip__m {
  display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 6px 2px;
  border: 1px solid var(--line-2); border-radius: var(--r-sm); background: var(--surface);
  font-size: var(--t-label); color: var(--text-2); text-transform: capitalize;
  transition: background var(--d-1), border-color var(--d-1), color var(--d-1);
}
.mstrip__m:hover { border-color: var(--line-3); color: var(--text); }
.mstrip__m:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 2px; }
.mstrip__l { line-height: 1.2; }
.mstrip__n { display: inline-flex; align-items: center; gap: 2px; min-height: 14px; font-size: var(--t-xs); color: var(--text-3); }
.mstrip__m.is-partial { background: var(--accent-soft); border-color: var(--accent-line); }
.mstrip__m.is-partial .mstrip__n { color: var(--accent-ink); }
.mstrip__m.is-full { background: var(--surface-3); border-color: var(--oak); }
.mstrip__m.is-full .mstrip__n { color: var(--text); }
.mstrip__m.is-on { background: var(--ink); border-color: var(--ink); color: var(--text-on-ink); }
.mstrip__m.is-on .mstrip__n { color: var(--oak); }
.mstrip__end { display: flex; align-items: center; }

@container main (max-width: 760px) {
  .mstrip__grid { grid-template-columns: repeat(6, minmax(0, 1fr)); min-width: 0; flex-basis: 100%; }
}
</style>
