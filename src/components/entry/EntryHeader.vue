<script setup>
// Entry bar: sheet type (with this month's counts), entry mode, member, keyboard legend,
// then the year bar + month strip, with the month picker for far jumps.
import Icon from '@/components/ui/Icon.vue'
import MonthPicker from '@/components/ui/MonthPicker.vue'
import MonthStrip from './MonthStrip.vue'

defineProps({
  type: { type: String, required: true },
  mode: { type: String, required: true },
  member: { type: String, default: '' },
  members: { type: Array, default: () => [] },
  month: { type: String, required: true },
  counts: { type: Object, default: () => ({ social: 0, design: 0 }) },
  stats: { type: Object, default: () => ({}) },          // month → { n, st }
  pickerStatus: { type: Object, default: () => ({}) },   // month → 'full' | 'partial'
})
const emit = defineEmits(['update:type', 'update:mode', 'update:member', 'update:month'])
</script>

<template>
  <section class="card eh">
    <div class="eh__bar">
      <div class="eh__ctl">
        <span class="eh__lab">Type de fiche</span>
        <div class="seg" v-glide role="radiogroup" aria-label="Type de fiche">
          <button type="button" role="radio" :aria-checked="type === 'social'" :class="{ 'is-on': type === 'social' }" @click="emit('update:type', 'social')">
            <Icon name="social" :size="14" /> Réseaux sociaux <span class="eh__n num">{{ counts.social }}</span>
          </button>
          <button type="button" role="radio" :aria-checked="type === 'design'" :class="{ 'is-on': type === 'design' }" @click="emit('update:type', 'design')">
            <Icon name="design" :size="14" /> Production graphique <span class="eh__n num">{{ counts.design }}</span>
          </button>
        </div>
      </div>

      <div class="eh__ctl">
        <span class="eh__lab">Mode de saisie</span>
        <div class="seg" v-glide role="radiogroup" aria-label="Mode de saisie">
          <button type="button" role="radio" :aria-checked="mode === 'form'" :class="{ 'is-on': mode === 'form' }" @click="emit('update:mode', 'form')">
            <Icon name="list" :size="14" /> Formulaire guidé
          </button>
          <button type="button" role="radio" :aria-checked="mode === 'grid'" :class="{ 'is-on': mode === 'grid' }" @click="emit('update:mode', 'grid')">
            <Icon name="grid" :size="14" /> Grille rapide
          </button>
        </div>
      </div>

      <label class="eh__ctl eh__mem">
        <span class="eh__lab">Membre</span>
        <select class="select" :value="member" @change="emit('update:member', $event.target.value)">
          <option v-for="m in members" :key="m" :value="m">{{ m }}</option>
        </select>
      </label>

      <span class="spacer" />

      <div class="eh__keys" aria-label="Raccourcis clavier">
        <Icon name="keyboard" :size="14" />
        <span><span class="kbd">Entrée</span> champ suivant</span>
        <span><span class="kbd">Ctrl</span> + <span class="kbd">Entrée</span> fiche suivante</span>
        <span>Calculs acceptés : <span class="num">13+1</span></span>
      </div>
    </div>

    <div class="eh__year">
      <MonthStrip :model-value="month" :stats="stats" :member="member" @update:model-value="emit('update:month', $event)">
        <MonthPicker :model-value="month" :status="pickerStatus" align="right" label="Aller à…" @update:model-value="emit('update:month', $event)" />
      </MonthStrip>
    </div>
  </section>
</template>

<style scoped>
.eh { display: flex; flex-direction: column; gap: var(--sp-4); }
.eh__bar { display: flex; gap: var(--sp-3) var(--sp-4); align-items: flex-end; flex-wrap: wrap; }
.eh__ctl { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.eh__lab { font-size: var(--t-label); color: var(--text-3); }
.eh__mem { min-width: 200px; }
.eh .seg button { display: inline-flex; align-items: center; gap: 6px; height: 30px; }
.eh__n { font-size: var(--t-xs); color: var(--text-4); }
.seg button.is-on .eh__n { color: var(--accent-ink); }
.eh__keys { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; font-size: var(--t-xs); color: var(--text-3); padding-bottom: 6px; }
.eh__keys > span { display: inline-flex; align-items: center; gap: 4px; }
.eh__year { padding-top: var(--sp-4); border-top: 1px solid var(--line); }

@container main (max-width: 1080px) {
  .eh__keys { flex-basis: 100%; padding-bottom: 0; }
  .eh__bar .spacer { display: none; }
}
@container main (max-width: 640px) {
  .eh__ctl, .eh__mem { flex: 1 1 100%; min-width: 0; }
  .eh .seg { width: 100%; }
  .eh .seg button { flex: 1; justify-content: center; padding: 0 8px; }
}
</style>
