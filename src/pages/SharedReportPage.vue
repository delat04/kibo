<script setup>
// Public, read-only view of a shared report version (route /s/:token). No sign-in required:
// the anon rpc get_shared_report returns the frozen snapshot + texts of exactly one version.
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { reportSlides } from '@/domain/report.js'
import { fetchSharedReport, sanitizeSectionHtml } from '@/stores/report.js'
import ReportDeck from '@/components/report/ReportDeck.vue'
import { printDeck } from '@/components/report/print.js'

const route = useRoute()
const state = ref('loading')          // loading | ready | gone | error
const doc = ref(null)
const deckRef = ref(null)

onMounted(async () => {
  try {
    const res = await fetchSharedReport(String(route.params.token || ''))
    if (!res || !res.snapshot) { state.value = 'gone'; return }
    const overrides = Object.fromEntries(Object.entries(res.overrides || {}).map(([k, v]) => [k, sanitizeSectionHtml(v)]))
    doc.value = { ...res, overrides }
    state.value = 'ready'
    document.title = `Rapport ${res.snapshot.period?.word?.toLowerCase() ?? ''} · ${res.snapshot.period?.label ?? ''}`
  } catch (e) {
    console.warn('shared report', e)
    state.value = 'error'
  }
})

const company = computed(() => {
  const c = doc.value?.company
  return (typeof c === 'string' && c) || doc.value?.snapshot?.company || 'KIBO'
})
const slides = computed(() => (doc.value ? reportSlides(doc.value.snapshot, doc.value.options || {}) : []))
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : '')
</script>

<template>
  <div class="srp">
    <header v-if="state === 'ready'" class="srp__head">
      <div>
        <div class="eyebrow">{{ company }} · rapport partagé</div>
        <h1 class="srp__title">Rapport {{ doc.snapshot.period.word.toLowerCase() }} — {{ doc.snapshot.period.label }}</h1>
        <div class="srp__meta">Version {{ doc.version }}<template v-if="doc.label"> · {{ doc.label }}</template> · figée le {{ fmtDate(doc.created_at) }}</div>
      </div>
      <button class="btn btn--primary" type="button" @click="printDeck(deckRef?.el)">Télécharger en PDF</button>
    </header>

    <div v-if="state === 'loading'" class="srp__state"><span class="spinner" /> Chargement du rapport…</div>
    <div v-else-if="state === 'gone'" class="srp__state">
      <h2>Lien indisponible</h2>
      <p class="muted">Ce lien de partage a expiré, a été révoqué ou n’existe pas.</p>
    </div>
    <div v-else-if="state === 'error'" class="srp__state">
      <h2>Chargement impossible</h2>
      <p class="muted">Vérifiez votre connexion puis rechargez la page.</p>
    </div>
    <template v-else>
      <ReportDeck
        v-if="slides.length"
        ref="deckRef"
        :slides="slides"
        :period="doc.snapshot.period"
        :company="company"
        :overrides="doc.overrides"
        read-only
        :allow-ai="false"
      />
      <div v-else class="srp__state"><p class="muted">Ce rapport ne contient aucune donnée.</p></div>
    </template>
  </div>
</template>

<style scoped>
.srp { max-width: 1340px; margin: 0 auto; padding: var(--sp-8) var(--sp-5) var(--sp-16); display: flex; flex-direction: column; gap: var(--sp-6); }
.srp__head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-4); flex-wrap: wrap; }
.srp__title { font-size: var(--t-xl); margin-top: var(--sp-1); }
.srp__meta { font-size: var(--t-label); color: var(--text-3); margin-top: var(--sp-1); }
.srp__state { display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); padding: var(--sp-16) var(--sp-5); text-align: center; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); }
@media print { .srp__head { display: none !important; } }
</style>
