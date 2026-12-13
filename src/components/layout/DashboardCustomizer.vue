<script setup>
// Choose which KPIs and charts the dashboard shows (also settable by the agent).
import { computed, ref } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { usePrefs, DASHBOARD_CHARTS } from '@/stores/prefs.js'
import { KPIS, KPI, CATS } from '@/domain/kpis.js'

const emit = defineEmits(['close'])
const prefs = usePrefs()
const q = ref('')
const zones = [['tiles', 'Indicateurs principaux', 'Grandes tuiles avec tendance (4 conseillées)'], ['strip', 'Bandeau', 'Petites tuiles sous les indicateurs principaux']]
const zone = ref('tiles')
const groups = computed(() => Object.entries(CATS).map(([c, label]) => ({
  c, label, items: KPIS.filter((k) => k.cat === c && (!q.value || k.label.toLowerCase().includes(q.value.toLowerCase()))),
})).filter((g) => g.items.length))
const sel = computed(() => prefs.dashboard[zone.value])
function ask() {
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', { detail: { kind: 'dashboard', id: 'dashboard', title: 'Tableau de bord', data: prefs.dashboard, prompt: 'Propose-moi une sélection d’indicateurs pour mon tableau de bord adaptée à mon rôle, puis applique-la.' } }))
  emit('close')
}
</script>

<template>
  <teleport to="body">
    <div class="dc-bg" @mousedown.self="emit('close')">
      <aside class="dc" role="dialog" aria-label="Personnaliser le tableau de bord" @keydown.esc="emit('close')">
        <header class="dc__head">
          <div><h3>Personnaliser le tableau de bord</h3><p class="muted">Vos choix sont enregistrés pour votre compte.</p></div>
          <button class="btn btn--ghost btn--icon btn--sm" aria-label="Fermer" @click="emit('close')"><Icon name="x" /></button>
        </header>

        <button class="dc__ai" @click="ask"><Icon name="sparkle" /> <span><span>Laisser l’agent choisir</span><span class="dim">Il propose une sélection adaptée à votre rôle et l’applique</span></span></button>

        <div class="seg" v-glide>
          <button v-for="[z, l] in zones" :key="z" :class="{ 'is-on': zone === z }" @click="zone = z">{{ l }} <span class="num dim">{{ prefs.dashboard[z].length }}</span></button>
        </div>
        <p class="dim dc__hint">{{ zones.find((x) => x[0] === zone)[2] }}</p>

        <ol v-if="sel.length" class="dc__order">
          <li v-for="(k, i) in sel" :key="k">
            <span class="num dim">{{ i + 1 }}</span><span class="truncate">{{ KPI[k].label }}</span>
            <button class="btn btn--ghost btn--icon btn--sm" :disabled="i === 0" aria-label="Monter" @click="prefs.move(zone, k, -1)"><Icon name="arrowUp" :size="13" /></button>
            <button class="btn btn--ghost btn--icon btn--sm" aria-label="Retirer" @click="prefs.toggle(zone, k)"><Icon name="x" :size="13" /></button>
          </li>
        </ol>

        <input v-model="q" class="input input--sm" placeholder="Rechercher un indicateur…" />
        <div class="dc__list">
          <section v-for="g in groups" :key="g.c">
            <p class="eyebrow">{{ g.label }}</p>
            <button v-for="k in g.items" :key="k.key" class="dc__item" :class="{ 'is-on': sel.includes(k.key) }" @click="prefs.toggle(zone, k.key)">
              <span class="dc__box"><Icon v-if="sel.includes(k.key)" name="check" :size="11" /></span>
              <span class="truncate">{{ k.label }}</span>
              <span class="dim dc__scope">{{ k.scope === 'design' ? 'graphisme' : 'réseaux' }}</span>
            </button>
          </section>
        </div>

        <div class="dc__charts">
          <p class="eyebrow">Graphiques</p>
          <label v-for="[id, l] in DASHBOARD_CHARTS" :key="id" class="dc__chart">
            <span class="switch" :class="{ 'is-on': prefs.dashboard.charts.includes(id) }" @click.prevent="prefs.toggle('charts', id)" /> {{ l }}
          </label>
        </div>

        <footer class="dc__foot">
          <button class="btn btn--sm btn--ghost" :disabled="prefs.isDefault" @click="prefs.setDashboard({}, { reset: true })"><Icon name="refresh" /> Disposition par défaut</button>
          <button class="btn btn--sm btn--primary" @click="emit('close')">Terminé</button>
        </footer>
      </aside>
    </div>
  </teleport>
</template>

<style scoped>
.dc-bg { position: fixed; inset: 0; z-index: var(--z-modal); background: color-mix(in oklab, var(--ink) 18%, transparent); display: flex; justify-content: flex-end; }
.dc { width: min(440px, 100vw); height: 100%; background: var(--surface); border-left: 1px solid var(--line); padding: 20px; display: flex; flex-direction: column; gap: 12px; overflow: hidden; animation: fade-up var(--d-3) var(--ease); }
.dc__head { display: flex; gap: 12px; align-items: flex-start; }
.dc__head > div { flex: 1; }
.dc__head h3 { font-size: var(--t-md); }
.dc__head p { font-size: var(--t-label); margin-top: 2px; }
.dc__ai { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border: 1px solid var(--accent-line); border-radius: var(--r-md); background: var(--accent-soft); text-align: left; color: var(--accent-ink); }
.dc__ai > span { display: flex; flex-direction: column; font-size: var(--t-sm); color: var(--text); }
.dc__ai .dim { font-size: var(--t-xs); }
.dc__hint { font-size: var(--t-xs); margin-top: -4px; }
.dc__order { list-style: none; margin: 0; padding: 6px; border: 1px solid var(--line); border-radius: var(--r-md); display: flex; flex-direction: column; gap: 2px; max-height: 190px; overflow: auto; }
.dc__order li { display: flex; align-items: center; gap: 8px; padding: 2px 4px 2px 8px; font-size: var(--t-sm); border-radius: var(--r-sm); }
.dc__order li:hover { background: var(--surface-2); }
.dc__order li .truncate { flex: 1; }
.dc__list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 4px; }
.dc__list .eyebrow { margin-bottom: 4px; }
.dc__item { width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: var(--r-sm); font-size: var(--t-sm); text-align: left; color: var(--text-2); }
.dc__item:hover { background: var(--surface-2); color: var(--text); }
.dc__item.is-on { color: var(--text); }
.dc__box { width: 16px; height: 16px; border-radius: 5px; border: 1px solid var(--line-3); display: grid; place-items: center; flex: none; }
.dc__item.is-on .dc__box { background: var(--ink); border-color: var(--ink); color: white; }
.dc__scope { margin-left: auto; font-size: var(--t-xs); }
.dc__charts { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
.dc__chart { display: flex; align-items: center; gap: 10px; font-size: var(--t-sm); cursor: pointer; }
.dc__foot { display: flex; justify-content: space-between; padding-top: 10px; border-top: 1px solid var(--line); }
</style>
