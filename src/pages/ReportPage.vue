<script setup>
// Rapport — WYSIWYG deck at the KIBO template: charts, comparisons and analyses generated from the
// platform data, editable in place, versioned, shareable and exportable to PDF.
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useReport } from '@/stores/report.js'
import { useData } from '@/stores/data.js'
import { useToasts } from '@/stores/toasts.js'
import ReportToolbar from '@/components/report/ReportToolbar.vue'
import ReportDeck from '@/components/report/ReportDeck.vue'
import VersionsDrawer from '@/components/report/VersionsDrawer.vue'
import ShareDialog from '@/components/report/ShareDialog.vue'
import ScheduleDialog from '@/components/report/ScheduleDialog.vue'
import { printDeck } from '@/components/report/print.js'

const rep = useReport()
const dataStore = useData()
const toasts = useToasts()

onMounted(() => rep.start())
onBeforeUnmount(() => rep.stop())

const deckRef = ref(null)
const dialog = ref(null)              // 'versions' | 'share' | 'schedule' | null
const shareVersion = ref(null)

const deckData = computed(() => rep.deck.data)
const logo = computed(() => { const s = dataStore.settings || {}; const v = s.logo || s.logoUrl; return typeof v === 'string' && v ? v : null })
const numbersFor = (topic) => rep.digest.json?.topics?.[topic] ?? null
const fmtDate = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '')

function onChange(key, html) { rep.setSection(key, html) }
/** Best posts edited on the slides (ReportPosts → ReportSlide → ReportDeck). */
function onPost(e) {
  if (!e || !e.op) return
  if (e.op === 'update') rep.updatePost(e.id, e.patch)
  else if (e.op === 'add') rep.addPost(e.post, e.at)
  else if (e.op === 'remove') rep.removePost(e.id)
  else if (e.op === 'shift') rep.shiftPost(e.id, e.delta)
  else if (e.op === 'drop') rep.dropPost(e.id, e.refId, e.after)
  else if (e.op === 'swapImg') rep.swapPostImages(e.id, e.refId)
  else if (e.op === 'boxes') rep.setPostBoxes(e.boxes)
}
function open(which) { if (which === 'share') shareVersion.value = null; dialog.value = which }
function openShare(versionId) { shareVersion.value = versionId; dialog.value = 'share' }
async function reset() {
  if (!window.confirm(`Réinitialiser tous les textes du rapport ${rep.period.label} ? Les analyses seront régénérées depuis les données.`)) return
  await rep.resetSections()
}
async function exportPdf() {
  await rep.flush()
  if (!printDeck(deckRef.value?.el)) { toasts.push({ tone: 'warn', title: 'Aucun rapport à exporter pour cette période.' }); return }
  toasts.push({ tone: 'info', title: 'Export PDF', body: 'Dans la fenêtre d’impression, choisissez « Enregistrer au format PDF » (A4 paysage, sans marges).', timeout: 6000 })
}
async function restoreViewed() {
  if (!rep.viewing) return
  if (window.confirm(`Restaurer les textes de la version ${rep.viewing.version} ? Les textes en cours seront remplacés.`)) await rep.restoreVersion(rep.viewing.id)
}
</script>

<template>
  <div class="rpg">
    <ReportToolbar @open="open" @reset="reset" @print="exportPdf" />

    <div v-if="rep.viewing" class="rpg__banner card">
      <span class="pill" :class="rep.viewing.status === 'final' ? 'pill--ok' : 'pill--warn'">v{{ rep.viewing.version }} · {{ rep.viewing.status === 'final' ? 'Finale' : 'Brouillon' }}</span>
      <span class="rpg__btxt">
        Version figée {{ rep.viewing.label ? `« ${rep.viewing.label} »` : '' }} du {{ fmtDate(rep.viewing.created_at) }} — lecture seule, chiffres de la date d’enregistrement.
      </span>
      <span class="spacer" />
      <button v-if="rep.canPublish" class="btn btn--sm" type="button" @click="openShare(rep.viewing.id)">Partager</button>
      <button v-if="rep.canWrite" class="btn btn--sm" type="button" @click="restoreViewed">Restaurer les textes</button>
      <button class="btn btn--sm btn--primary" type="button" @click="rep.closeVersion()">Revenir au rapport en cours</button>
    </div>

    <div v-if="dataStore.status === 'loading' || (rep.docLoading && !rep.slides.length)" class="rpg__state card"><span class="spinner" /> Préparation du rapport…</div>
    <div v-else-if="!rep.slides.length" class="rpg__state card">
      <p>Aucune donnée saisie pour {{ deckData.period.label }}.</p>
      <p class="muted">Saisissez les chiffres dans « Saisie des données » : le rapport se génère automatiquement.</p>
    </div>
    <ReportDeck
      v-else
      ref="deckRef"
      :slides="rep.slides"
      :period="deckData.period"
      :company="deckData.company"
      :logo="logo"
      :overrides="rep.deck.overrides"
      :read-only="rep.readOnly || rep.docLoading"
      :rev="rep.remoteRev"
      :numbers-for="numbersFor"
      :entities="dataStore.entities"
      :networks="dataStore.networks"
      @change="onChange"
      @post="onPost"
    />

    <VersionsDrawer :open="dialog === 'versions'" @close="dialog = null" @share="openShare" />
    <ShareDialog :open="dialog === 'share'" :version-id="shareVersion" @close="dialog = null" />
    <ScheduleDialog :open="dialog === 'schedule'" @close="dialog = null" />
  </div>
</template>

<style scoped>
.rpg { display: flex; flex-direction: column; gap: var(--sp-3); min-width: 0; }
.rpg__banner { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; padding: var(--sp-3) var(--sp-4); background: var(--accent-soft); border-color: var(--accent-line); }
.rpg__btxt { font-size: var(--t-label); color: var(--text-2); }
.rpg__state { display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); padding: var(--sp-8); text-align: center; color: var(--text-2); }
.rpg__state .spinner { margin-bottom: var(--sp-1); }
@media print { .rpg__banner, .rpg__state { display: none !important; } }
</style>
