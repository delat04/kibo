<script setup>
// Versions of the current period: save (label + status), list, view read-only, restore.
import { ref, watch } from 'vue'
import { useReport } from '@/stores/report.js'
import RpDialog from './RpDialog.vue'

const props = defineProps({ open: { type: Boolean, default: false } })
const emit = defineEmits(['close', 'share'])
const rep = useReport()

const label = ref('')
const status = ref('final')
const busy = ref(false)
const loading = ref(false)

watch(() => [props.open, rep.periodKey, rep.doc.id], async ([o]) => {
  if (!o) return
  loading.value = true
  await rep.listVersions()
  loading.value = false
}, { immediate: true })

async function save() {
  busy.value = true
  const v = await rep.saveVersion(label.value.trim(), status.value)
  busy.value = false
  if (v) label.value = ''
}
async function view(v) { if (await rep.loadVersion(v.id)) emit('close') }
async function restore(v) {
  if (!window.confirm(`Restaurer les textes de la version ${v.version} ? Les textes en cours seront remplacés.`)) return
  if (await rep.restoreVersion(v.id)) emit('close')
}
const fmtDate = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '')
const SRC = { manual: 'Manuelle', schedule: 'Planifiée', agent: 'Agent IA' }
</script>

<template>
  <RpDialog :open="open" variant="drawer" width="440px" title="Versions" :sub="`Rapport ${rep.period.word.toLowerCase()} · ${rep.period.label}`" @close="emit('close')">
    <form v-if="rep.canWrite" class="vd__save" @submit.prevent="save">
      <label class="field">
        <span class="field__label">Nouvelle version</span>
        <input v-model="label" class="input" maxlength="120" placeholder="Libellé (ex. « Envoyé au comité »)">
      </label>
      <div class="row">
        <div class="vd__status" role="radiogroup" aria-label="Statut">
          <button type="button" class="chip" :class="{ 'is-on': status === 'final' }" @click="status = 'final'">Finale</button>
          <button type="button" class="chip" :class="{ 'is-on': status === 'draft' }" @click="status = 'draft'">Brouillon</button>
        </div>
        <span class="spacer" />
        <button class="btn btn--primary btn--sm" type="submit" :aria-busy="busy">Enregistrer</button>
      </div>
      <p class="field__hint">La version fige les chiffres actuels et les textes du rapport.</p>
    </form>

    <div class="vd__list">
      <div v-if="loading" class="row muted"><span class="spinner" /> Chargement…</div>
      <p v-else-if="!rep.versions.length" class="muted vd__empty">Aucune version enregistrée pour cette période.</p>
      <article v-for="v in rep.versions" :key="v.id" class="vd__item" :class="{ 'is-on': rep.viewing?.id === v.id }">
        <div class="vd__top">
          <span class="num vd__no">v{{ v.version }}</span>
          <span class="vd__label truncate">{{ v.label || 'Sans libellé' }}</span>
          <span class="pill" :class="v.status === 'final' ? 'pill--ok' : 'pill--warn'">{{ v.status === 'final' ? 'Finale' : 'Brouillon' }}</span>
        </div>
        <div class="vd__meta">{{ fmtDate(v.created_at) }} · {{ SRC[v.source] || v.source }}</div>
        <div class="vd__actions">
          <button class="btn btn--sm" type="button" @click="view(v)">Voir</button>
          <button v-if="rep.canWrite" class="btn btn--sm" type="button" @click="restore(v)">Restaurer les textes</button>
          <button v-if="rep.canPublish" class="btn btn--sm btn--ghost" type="button" @click="emit('share', v.id)">Partager</button>
        </div>
      </article>
    </div>
  </RpDialog>
</template>

<style scoped>
.vd__save { display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-4); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-2); margin-bottom: var(--sp-5); }
.vd__status { display: flex; gap: var(--sp-1); }
.vd__list { display: flex; flex-direction: column; gap: var(--sp-2); }
.vd__empty { font-size: var(--t-sm); }
.vd__item { border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--sp-3) var(--sp-4); display: flex; flex-direction: column; gap: 6px; }
.vd__item.is-on { background: var(--accent-soft); border-color: var(--accent-line); }
.vd__top { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.vd__no { font-size: var(--t-sm); color: var(--text-3); }
.vd__label { flex: 1; min-width: 0; }
.vd__meta { font-size: var(--t-xs); color: var(--text-3); }
.vd__actions { display: flex; gap: var(--sp-1); flex-wrap: wrap; margin-top: 2px; }
</style>
