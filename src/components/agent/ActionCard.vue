<script setup>
// A write the agent wants to make, shown as a before/after diff.
import { computed, ref } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { useAgent } from '@/stores/agent.js'

const props = defineProps({ action: { type: Object, required: true } })
const agent = useAgent()
const open = ref(true)
const changes = computed(() => props.action.preview?.changes ?? [])
const warnings = computed(() => props.action.preview?.warnings ?? [])
const STATUS = {
  pending: ['warn', 'À valider'], applied: ['ok', 'Appliqué'], rejected: ['', 'Rejeté'],
  failed: ['bad', 'Échec'], undone: ['info', 'Annulé'], expired: ['', 'Expiré'],
}
const st = computed(() => STATUS[props.action.status] ?? ['', props.action.status])
const fmt = (v) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'number' ? v.toLocaleString('fr-FR') : String(v))
const shown = computed(() => (open.value ? changes.value.slice(0, 12) : []))
/** Changes grouped by target, so a fiche label is shown once, not on every row. */
const groups = computed(() => { const m = new Map(); for (const c of shown.value) { if (!m.has(c.target)) m.set(c.target, []); m.get(c.target).push(c) } return [...m.entries()] })
</script>

<template>
  <div class="ac" :class="`is-${action.status}`">
    <div class="ac__head">
      <span class="ac__icon"><Icon :name="action.status === 'pending' ? 'lock' : action.status === 'applied' ? 'check' : 'edit'" :size="14" /></span>
      <div class="ac__title">
        <p>{{ action.title }}</p>
        <p class="ac__meta">
          <span class="pill" :class="st[0] && `pill--${st[0]}`">{{ st[1] }}</span>
          <span v-if="action.mode === 'auto' && action.status === 'applied'" class="dim">appliqué automatiquement</span>
          <span class="dim">{{ changes.length }} changement(s)</span>
        </p>
      </div>
      <button v-if="changes.length" class="btn btn--ghost btn--icon btn--sm" :aria-expanded="open" aria-label="Détails" @click="open = !open">
        <Icon :name="open ? 'chevronDown' : 'chevronRight'" />
      </button>
    </div>

    <div v-for="[target, rows] in groups" :key="target" class="ac__grp">
      <p v-if="groups.length > 1 || !action.title?.includes(target)" class="ac__target">{{ target }}</p>
      <table class="ac__diff">
        <tbody>
          <tr v-for="(c, i) in rows" :key="i">
            <td class="ac__f">{{ c.field }}</td>
            <td class="ac__v num ac__before">{{ fmt(c.before) }}</td>
            <td class="ac__arrow"><Icon name="arrowRight" :size="12" /></td>
            <td class="ac__v num ac__after">{{ fmt(c.after) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="open && changes.length > 12" class="dim ac__more">+ {{ changes.length - 12 }} autre(s) changement(s)</p>
    <ul v-if="warnings.length" class="ac__warn">
      <li v-for="(w, i) in warnings" :key="i"><Icon name="alert" :size="13" /> {{ w }}</li>
    </ul>
    <p v-if="action.error" class="ac__err">{{ action.error }}</p>

    <div v-if="action.status === 'pending' || action.status === 'applied'" class="ac__bar">
      <template v-if="action.status === 'pending'">
        <button class="btn btn--sm btn--primary" :aria-busy="action.busy" @click="agent.decide(action.id, 'apply')"><Icon name="check" /> Appliquer</button>
        <button class="btn btn--sm btn--ghost" :disabled="action.busy" @click="agent.decide(action.id, 'reject')">Rejeter</button>
      </template>
      <button v-else class="btn btn--sm" :aria-busy="action.busy" @click="agent.decide(action.id, 'undo')"><Icon name="undo" /> Annuler</button>
    </div>
  </div>
</template>

<style scoped>
.ac { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.ac.is-pending { border-color: var(--accent-line); background: linear-gradient(var(--surface), var(--surface)) padding-box; }
.ac__head { display: flex; gap: 10px; align-items: flex-start; }
.ac__icon { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--text-3); }
.is-pending .ac__icon { background: var(--warn-soft); color: var(--warn); }
.is-applied .ac__icon { background: var(--ok-soft); color: var(--ok); }
.ac__title { flex: 1; min-width: 0; font-size: var(--t-sm); }
.ac__meta { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 4px; font-size: var(--t-xs); }
.ac__diff { font-size: var(--t-label); }
.ac__diff td { padding: 6px 4px; border-top: 1px solid var(--line); vertical-align: top; }
.ac__f { line-height: 1.35; width: 46%; color: var(--text-2); }
.ac__target { font-size: var(--t-xs); color: var(--text-3); margin-bottom: 2px; }
.ac__grp + .ac__grp { margin-top: 4px; }
.ac__v { white-space: pre-wrap; word-break: break-word; max-width: 140px; }
.ac__before { color: var(--text-3); text-decoration: line-through; text-decoration-color: color-mix(in oklab, var(--bordeaux) 40%, transparent); }
.ac__after { color: var(--text); }
.ac__arrow { color: var(--text-4); width: 16px; }
.ac__more { font-size: var(--t-xs); }
.ac__warn { margin: 0; padding: 8px 10px; list-style: none; border-radius: var(--r-sm); background: var(--warn-soft); color: var(--warn); font-size: var(--t-xs); display: flex; flex-direction: column; gap: 4px; }
.ac__warn li { display: flex; gap: 6px; align-items: flex-start; }
.ac__err { font-size: var(--t-xs); color: var(--bad); }
.ac__bar { display: flex; gap: 6px; }
</style>
