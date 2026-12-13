<script setup>
// Automatic drafts: one schedule per report kind (day of month + UTC hour). The server cron enqueues an
// agent task that writes the analyses and saves a draft version.
import { ref, watch } from 'vue'
import { isCloud } from '@/lib/supabase.js'
import { REPORT_KINDS } from '@/domain/report.js'
import { useReport } from '@/stores/report.js'
import { useToasts } from '@/stores/toasts.js'
import RpDialog from './RpDialog.vue'

const props = defineProps({ open: { type: Boolean, default: false } })
const emit = defineEmits(['close'])
const rep = useReport()
const toasts = useToasts()
const rows = ref([])
const busy = ref(false)

watch(() => props.open, async (o) => {
  if (!o) return
  rows.value = (await rep.getSchedules()).map((s) => ({ ...s }))
}, { immediate: true })

const WHEN = { month: 'chaque mois, pour le mois écoulé', quarter: 'en janvier, avril, juillet et octobre, pour le trimestre écoulé', year: 'en janvier, pour l’année écoulée' }
const label = Object.fromEntries(REPORT_KINDS)
const localHour = (h) => { const d = new Date(); d.setUTCHours(h, 0, 0, 0); return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) }

async function save() {
  busy.value = true
  let ok = true
  for (const r of rows.value) ok = !!(await rep.setSchedule(r)) && ok
  busy.value = false
  if (ok) { toasts.push({ tone: 'ok', title: 'Planification enregistrée' }); emit('close') }
}
</script>

<template>
  <RpDialog :open="open" title="Planifier les brouillons" sub="L’agent prépare un brouillon du rapport et l’enregistre comme version « Brouillon »." width="620px" @close="emit('close')">
    <p v-if="!isCloud" class="sc__note">Mode local : la planification est enregistrée mais ne s’exécute qu’avec le serveur (mode cloud).</p>
    <div class="sc__rows">
      <div v-for="r in rows" :key="r.kind" class="sc__row" :class="{ 'is-off': !r.enabled }">
        <button type="button" class="switch" :class="{ 'is-on': r.enabled }" role="switch" :aria-checked="r.enabled" :aria-label="`Activer ${label[r.kind]}`" @click="r.enabled = !r.enabled" />
        <div class="sc__txt">
          <div>Rapport {{ label[r.kind].toLowerCase() }}</div>
          <div class="sc__when">{{ WHEN[r.kind] }}<template v-if="r.last_run_at"> · dernier : {{ new Date(r.last_run_at).toLocaleDateString('fr-FR') }}</template></div>
        </div>
        <label class="field sc__f">
          <span class="field__label">Jour</span>
          <select v-model.number="r.day_of_month" class="select input--sm" :disabled="!r.enabled">
            <option v-for="d in 28" :key="d" :value="d">{{ d }}</option>
          </select>
        </label>
        <label class="field sc__f">
          <span class="field__label">Heure (UTC)</span>
          <select v-model.number="r.hour_utc" class="select input--sm" :disabled="!r.enabled">
            <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ String(h - 1).padStart(2, '0') }}:00 · {{ localHour(h - 1) }} local</option>
          </select>
        </label>
      </div>
    </div>
    <template #foot>
      <button class="btn" type="button" @click="emit('close')">Annuler</button>
      <button class="btn btn--primary" type="button" :aria-busy="busy" @click="save">Enregistrer</button>
    </template>
  </RpDialog>
</template>

<style scoped>
.sc__note { font-size: var(--t-label); color: var(--warn); background: var(--warn-soft); border-radius: var(--r-sm); padding: 8px 12px; margin-bottom: var(--sp-4); }
.sc__rows { display: flex; flex-direction: column; gap: var(--sp-2); }
.sc__row { display: grid; grid-template-columns: auto 1fr 80px 190px; gap: var(--sp-3); align-items: center; padding: var(--sp-3) var(--sp-4); border: 1px solid var(--line); border-radius: var(--r-md); }
.sc__row.is-off .sc__txt { color: var(--text-3); }
.sc__when { font-size: var(--t-xs); color: var(--text-3); margin-top: 2px; }
.sc__f .field__label { font-size: var(--t-xs); }
@media (max-width: 600px) { .sc__row { grid-template-columns: auto 1fr; } .sc__f { grid-column: span 1; } }
</style>
