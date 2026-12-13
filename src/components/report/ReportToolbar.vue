<script setup>
// Period controls + report actions.
import { ref, computed, watch, nextTick, onMounted } from 'vue'
import { REPORT_KINDS } from '@/domain/report.js'
import { useReport } from '@/stores/report.js'
import Icon from '@/components/ui/Icon.vue'

const emit = defineEmits(['open', 'reset', 'print'])
const rep = useReport()

/* segmented control with gliding thumb (.seg uses --gx / --gw) */
const seg = ref(null)
async function glide() {
  await nextTick()
  const b = seg.value?.querySelector('button.is-on')
  if (!b) return
  seg.value.style.setProperty('--gx', b.offsetLeft + 'px')
  seg.value.style.setProperty('--gw', b.offsetWidth + 'px')
}
watch(() => rep.kind, glide)
onMounted(() => { glide(); document.fonts?.ready?.then(glide) })

const anchorValue = computed({
  get: () => rep.anchors.find((a) => a.periodKey === rep.periodKey)?.value ?? rep.period.anchor,
  set: (v) => rep.setAnchor(v),
})
const status = computed(() => {
  if (rep.viewing) return null
  if (rep.saving || rep.pending) return { tone: 'pill--info pill--live', text: 'Enregistrement…' }
  if (rep.remoteEdit && Date.now() - rep.remoteEdit.at < 60000) return { tone: 'pill--accent', text: rep.remoteEdit.via === 'agent' ? 'Modifié par l’agent' : 'Modifié par un collègue' }
  if (rep.savedAt) return { tone: 'pill--ok', text: 'Enregistré' }
  return null
})
</script>

<template>
  <div class="rpt card">
    <div class="rpt__row">
      <div ref="seg" class="seg" role="tablist" aria-label="Type de rapport">
        <button
          v-for="[k, l] in REPORT_KINDS"
          :key="k"
          type="button"
          role="tab"
          :class="{ 'is-on': rep.kind === k }"
          :aria-selected="rep.kind === k"
          @click="rep.setKind(k)"
        >{{ l }}</button>
      </div>
      <select v-model="anchorValue" class="select input--sm rpt__anchor" aria-label="Période">
        <option v-for="a in rep.anchors" :key="a.periodKey" :value="a.value">{{ a.label }}</option>
      </select>
      <span v-if="status" class="pill" :class="status.tone">{{ status.text }}</span>
      <span class="spacer" />
      <button class="btn btn--sm" type="button" @click="emit('open', 'versions')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 7v5l3 2" /><circle cx="12" cy="12" r="8.5" /></svg>
        Versions
      </button>
      <button v-if="rep.canPublish" class="btn btn--sm" type="button" @click="emit('open', 'share')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
        Partager
      </button>
      <button v-if="rep.canSchedule" class="btn btn--sm" type="button" @click="emit('open', 'schedule')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
        Planifier
      </button>
      <button v-if="rep.canWrite && !rep.viewing" class="btn btn--sm btn--ghost" type="button" title="Réinitialiser les textes (revenir aux analyses générées)" @click="emit('reset')"><Icon name="refresh" /> Réinitialiser</button>
      <button class="btn btn--sm btn--primary" type="button" @click="emit('print')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 9V3.5h10V9M7 17H4.5V10a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1v7H17" /><path d="M7 14h10v6.5H7z" /></svg>
        Exporter en PDF
      </button>
    </div>
    <p class="rpt__hint">
      Les graphiques, comparaisons et analyses sont générés depuis vos données et se mettent à jour automatiquement.
      <template v-if="rep.canWrite && !rep.viewing">Cliquez dans un texte pour le modifier ; le bouton « IA » d’une section la confie à l’agent. Les meilleurs posts se modifient sur leurs slides : image, textes, chiffres, glisser-déposer pour les réordonner.</template>
      <template v-else-if="!rep.canWrite">Lecture seule : la modification nécessite la permission « report.write ».</template>
    </p>
  </div>
</template>

<style scoped>
.rpt { padding: var(--sp-3) var(--sp-4); }
.rpt__row { display: flex; gap: var(--sp-2); align-items: center; flex-wrap: wrap; }
.rpt__anchor { width: 210px; }
.rpt__hint { margin-top: var(--sp-2); font-size: var(--t-label); color: var(--text-3); }
@media print { .rpt { display: none !important; } }
</style>
