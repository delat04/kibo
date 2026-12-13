<script setup>
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '@/components/ui/Icon.vue'
import FilterBar from '@/components/layout/FilterBar.vue'
import KpiTile from '@/components/charts/KpiTile.vue'
import ChartCard from '@/components/charts/ChartCard.vue'
import Gauge from '@/components/charts/Gauge.vue'
import AgentComposer from '@/components/agent/AgentComposer.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAnalysis } from '@/composables/useAnalysis.js'
import { useAuth } from '@/stores/auth.js'
import { useAgent } from '@/stores/agent.js'
import { useUI } from '@/stores/ui.js'
import { KPI, STATUS_TXT, targetText } from '@/domain/kpis.js'
import { completeness } from '@/domain/fields.js'
import { fmtU } from '@/domain/utils.js'
import { NET_COLORS } from '@/lib/chartTheme.js'
import { isCloud } from '@/lib/supabase.js'
import { demoRecords } from '@/lib/demo.js'
import { usePrefs } from '@/stores/prefs.js'
import DashboardCustomizer from '@/components/layout/DashboardCustomizer.vue'
import BrandLines from '@/components/ui/BrandLines.vue'

const A = useAnalysis()
const auth = useAuth(), agent = useAgent(), ui = useUI(), router = useRouter()
const composer = ref(null)
const prefs = usePrefs()
const customizing = ref(false)
const show = (id) => prefs.dashboard.charts.includes(id)
// Sticky ask box: compact once it is pinned under the top bar
const sentinel = ref(null), stuck = ref(false)
let io = null
onMounted(() => { io = new IntersectionObserver(([e]) => { stuck.value = !e.isIntersecting }, { rootMargin: '-110px 0px 0px 0px' }); if (sentinel.value) io.observe(sentinel.value) })
onBeforeUnmount(() => io?.disconnect())

const first = computed(() => (auth.user ? (auth.name || '').split(/[\s@]/)[0] : ''))
const hello = computed(() => { const h = new Date().getHours(); return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir' })
const hasData = computed(() => A.data.records.length > 0)

const head = computed(() => prefs.dashboard.tiles.map((k) => ({ e: A.kpi(k), spark: A.series(k).values })))
const second = computed(() => prefs.dashboard.strip.map((k) => A.kpi(k)))

const reach = computed(() => { const s = A.series('reach', { all: true }); const i = A.series('impressions', { all: true }); return { cats: s.labels, series: [{ name: 'Portée', data: s.values }, { name: 'Impressions', data: i.values }] } })
const engByEntity = computed(() => { const rows = A.by('engagement', 'entity', { sort: 'desc' }).slice(0, 10); return { cats: rows.map((r) => r.value), series: [{ name: 'Engagement', data: rows.map((r) => r.v) }] } })
const audience = computed(() => { const rows = A.by('followers', 'network'); return { labels: rows.map((r) => r.value), values: rows.map((r) => r.v ?? 0) } })
const design = computed(() => { const v = A.series('d_visuals'); const t = A.series('d_onTime'); return { cats: v.labels, series: [{ name: 'Visuels livrés', type: 'column', data: v.values }, { name: 'Dans les délais (%)', type: 'line', data: t.values }] } })

// "Needs you": what deserves attention now, ranked.
const needs = computed(() => {
  const out = []
  for (const a of agent.pendingActions.slice(0, 2)) out.push({ icon: 'lock', tone: 'warn', title: a.title, sub: 'Proposition de l’agent à valider', run: () => { ui.dockOpen = true } })
  const bad = A.score.value.detail.filter((d) => d.st === 'bad').slice(0, 3)
  for (const d of bad) {
    const k = KPI[d.key]
    out.push({ icon: 'alert', tone: 'bad', title: `${k.label} sous la cible`, sub: `${fmtU(d.v, k.unit)} pour une cible ${targetText(A.ctx.value.targets?.[d.key] ?? k.target, k.unit)}`, run: () => ask(`Pourquoi « ${k.label} » est sous sa cible ? Ventile par entité et réseau, puis propose 3 actions.`) })
  }
  const last = A.data.months.at(-1)
  const incomplete = A.data.records.filter((r) => r.month === last && completeness(r) < 1).length
  if (incomplete) out.push({ icon: 'data', tone: 'info', title: `${incomplete} fiche(s) incomplète(s)`, sub: `Mois le plus récent`, run: () => ask('Vérifie la qualité des données du dernier mois et dis-moi quoi compléter.') })
  return out.slice(0, 5)
})
const focus = computed(() => {
  const d = A.score.value.detail.filter((x) => x.st === 'bad')[0]
  if (!d) return null
  const e = A.kpi(d.key)
  return { e, label: e.def.label }
})
async function loadDemo() { await A.data.upsertRecords(demoRecords({ entities: A.data.entities, members: A.data.members, networks: A.data.networks }), 'Données de démonstration') }
function ask(t) { ui.dockOpen = true; agent.send(t) }
const ideas = ['Résume le dernier mois en 5 points', 'Quelle entité progresse le plus ?', 'Prépare le rapport mensuel', 'Trouve les données manquantes']
</script>

<template>
  <div class="ov">
    <!-- Hero: talk to the agent from the dashboard -->
    <section class="hero">
      <div class="hero__text">
        <p class="eyebrow">{{ A.periodLabel.value }}<template v-if="A.prevLabel.value"> · comparé à {{ A.prevLabel.value }}</template></p>
        <h2 class="hero__h">{{ hello }}{{ first ? ', ' + first : '' }}. Que voulez-vous piloter aujourd’hui ?</h2>
      </div>

    </section>
    <div ref="sentinel" class="hero__sentinel" aria-hidden="true" />
    <div class="hero__ask" :class="{ 'is-stuck': stuck }">
        <div class="hero__inner"><AgentComposer ref="composer" variant="hero" placeholder="Ex. « Compare l’engagement LinkedIn de CFAC Group sur 3 mois et propose un plan »" /></div>
    </div>
    <div class="hero__ideas">
      <button v-for="i in ideas" :key="i" class="chip" @click="ask(i)"><Icon name="sparkle" :size="13" /> {{ i }}</button>
    </div>

    <FilterBar>
      <button class="btn btn--sm" @click="customizing = true"><Icon name="dashboard" /> Personnaliser</button>
    </FilterBar>
    <DashboardCustomizer v-if="customizing" @close="customizing = false" />

    <EmptyState v-if="!hasData" icon="data" title="Aucune donnée pour l’instant"
      text="Importez votre classeur Excel KIBO ou saisissez une première fiche : tous les KPI, graphiques et le rapport se calculent automatiquement.">
      <router-link to="/donnees" class="btn btn--primary"><Icon name="upload" /> Importer un classeur</router-link>
      <router-link to="/saisie" class="btn"><Icon name="plus" /> Saisir une fiche</router-link>
      <button v-if="!isCloud" class="btn btn--ghost" @click="loadDemo"><Icon name="play" /> Charger une démo</button>
    </EmptyState>

    <template v-else>
      <div class="ov__top">
        <section class="card ov__score">
          <header class="card__head"><div><h3 class="card__title">Score d’atteinte</h3><p class="card__sub">Part des KPI à cible atteints (proches = ½)</p></div></header>
          <Gauge :value="A.score.value.score" label="KPI à cible" />
          <div class="ov__counts">
            <span class="pill pill--ok">{{ A.score.value.ok }} atteints</span>
            <span class="pill pill--warn">{{ A.score.value.warn }} proches</span>
            <span class="pill pill--bad">{{ A.score.value.bad }} à améliorer</span>
          </div>
        </section>
        <div class="ov__tiles">
          <KpiTile v-for="t in head" :key="t.e.key" :e="t.e" :spark="t.spark" />
        </div>
        <section class="card ov__needs">
          <header class="card__head"><div><h3 class="card__title">À traiter</h3><p class="card__sub">{{ needs.length }} point(s) cette période</p></div></header>
          <ul class="needs">
            <li v-for="(n, i) in needs" :key="i">
              <button class="needs__row" @click="n.run()">
                <span class="needs__ic" :class="`is-${n.tone}`"><Icon :name="n.icon" :size="15" /></span>
                <span class="needs__t"><span>{{ n.title }}</span><span class="dim">{{ n.sub }}</span></span>
                <Icon name="chevronRight" class="dim" />
              </button>
            </li>
            <li v-if="!needs.length" class="muted" style="font-size: var(--t-label); padding: 8px 0">Rien d’urgent : tous les KPI suivis sont dans leur cible.</li>
          </ul>
        </section>
      </div>

      <div class="ov__strip">
        <KpiTile v-for="e in second" :key="e.key" :e="e" compact />
      </div>

      <div class="ov__grid">
        <ChartCard v-if="show('ov-reach')" id="ov-reach" title="Portée et impressions" sub="Par mois, tous les comptes filtrés" type="area" :categories="reach.cats" :series="reach.series" :kpis="['reach', 'impressions']" class="span-2" />
        <section v-if="focus && show('ov-focus')" class="card card--ink ov__focus" data-focus-id="ov-focus">
          <BrandLines />
          <span class="pill pill--ink ov__focus-pill">Point d’attention</span>
          <p class="ov__focus-v num">{{ fmtU(focus.e.v, focus.e.def.unit) }}</p>
          <p class="ov__focus-t">{{ focus.label }} est sous sa cible ({{ targetText(focus.e.target, focus.e.def.unit) }}).</p>
          <p class="muted" style="font-size: var(--t-label)">{{ STATUS_TXT[focus.e.status] }}<template v-if="focus.e.delta"> · {{ focus.e.delta.text }} vs période précédente</template></p>
          <button class="btn btn--sm ov__focus-b" @click="ask(`Analyse en profondeur « ${focus.label} » : causes, entités et réseaux concernés, et plan d’action chiffré.`)"><Icon name="sparkle" /> Analyser avec l’IA</button>
        </section>
        <ChartCard v-if="show('ov-eng-entity')" id="ov-eng-entity" title="Engagement par entité" sub="Taux d’engagement, du plus haut au plus bas" type="bar" horizontal unit="pct" :categories="engByEntity.cats" :series="engByEntity.series" :kpis="['engagement']" :height="300" />
        <ChartCard v-if="show('ov-audience')" id="ov-audience" title="Audience par réseau" sub="Abonnés en fin de période" type="donut" :series="audience.values" :options="{ labels: audience.labels, legend: { position: 'bottom' }, stroke: { width: 2, colors: ['#fff'] }, plotOptions: { pie: { donut: { size: '72%' } } } }" :colors="audience.labels.map((l) => NET_COLORS[l] ?? '#b9ab82')" :kpis="['followers']" :height="300" />
        <ChartCard v-if="show('ov-design')" id="ov-design" title="Production graphique" sub="Visuels livrés et respect des délais" type="line" :categories="design.cats" :series="design.series" :kpis="['d_visuals', 'd_onTime']" :height="300"
          :options="{ stroke: { width: [0, 2] }, yaxis: [{ labels: { formatter: (v) => Math.round(v) } }, { opposite: true, max: 100, labels: { formatter: (v) => Math.round(v) + ' %' } }] }" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.ov { display: flex; flex-direction: column; gap: var(--sp-5); }
.hero { display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-2) 0 0; max-width: 880px; }
.hero__h { font-size: var(--t-lg); letter-spacing: -0.015em; line-height: 1.25; margin-top: 4px; }
.hero__ideas { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; mask-image: linear-gradient(90deg, #000 92%, transparent); }
.hero__ideas .chip { flex: none; }
.hero__sentinel { height: 1px; margin-bottom: -1px; }
.hero__inner { max-width: 880px; }
.hero__ideas { max-width: 880px; margin-top: calc(-1 * var(--sp-3)); }
.hero__ask { position: sticky; top: var(--tb-h, 100px); z-index: calc(var(--z-sticky) - 1); padding: 6px 0 8px; background: var(--bg); transition: padding var(--d-2); }
.hero__ask.is-stuck { border-bottom: 1px solid var(--line); margin: 0 calc(-1 * var(--sp-8)); padding: 4px var(--sp-8) 10px; }
.hero__ask.is-stuck :deep(.cp__foot), .hero__ask.is-stuck :deep(.cp__hint) { display: none; }
.hero__ask.is-stuck :deep(.cp__box) { flex-direction: row; align-items: center; padding: 6px 6px 6px 16px; gap: 8px; }
.hero__ask.is-stuck :deep(.cp__bar) { flex: none; }
.hero__ask.is-stuck :deep(.cp__bar .seg), .hero__ask.is-stuck :deep(.cp__bar .spacer) { display: none; }
.hero__ask.is-stuck :deep(.cp__input) { font-size: var(--t-sm); min-height: 22px; }
.hero__ask.is-stuck :deep(.cp__chips) { display: none; }
.ov__top { display: grid; grid-template-columns: minmax(240px, 1fr) minmax(0, 2fr) minmax(260px, 1fr); gap: var(--sp-4); }
.ov__score { display: flex; flex-direction: column; justify-content: space-between; gap: var(--sp-3); }
.ov__counts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.ov__tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
.needs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.needs li + li { border-top: 1px solid var(--line); }
.needs__row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px 0; text-align: left; }
.needs__ic { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--text-2); }
.needs__ic.is-bad { background: var(--bad-soft); color: var(--bad); } .needs__ic.is-warn { background: var(--warn-soft); color: var(--warn); } .needs__ic.is-info { background: var(--info-soft); color: var(--info); }
.needs__t { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: var(--t-sm); line-height: 1.35; }
.needs__t .dim { font-size: var(--t-xs); }
.needs__t > span:first-child { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ov__strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: var(--sp-3); }
.ov__grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-4); }
.span-2 { grid-column: span 2; }
.ov__focus { position: relative; overflow: hidden; isolation: isolate; display: flex; flex-direction: column; gap: 10px; justify-content: flex-end; background: var(--ink); min-height: 280px; }
.ov__focus > :not(.bl) { position: relative; z-index: 1; }
.ov__focus-pill { align-self: flex-start; }
.ov__focus-v { font-size: var(--t-3xl); font-weight: 300; letter-spacing: -0.04em; line-height: 1; margin-top: auto; }
.ov__focus-t { font-size: var(--t-md); line-height: 1.3; }
.ov__focus-b { align-self: flex-start; margin-top: 6px; background: var(--surface); color: var(--ink); border-color: transparent; }
@container main (max-width: 1020px) { .ov__top { grid-template-columns: 1fr 1fr; } .ov__tiles { grid-column: span 2; grid-template-columns: repeat(2, minmax(0, 1fr)); } .ov__strip { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container main (max-width: 680px) { .ov__grid { grid-template-columns: 1fr; } .span-2 { grid-column: auto; } .ov__top { grid-template-columns: 1fr; } .ov__tiles { grid-column: auto; grid-template-columns: repeat(2, minmax(0, 1fr)); } .ov__strip { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
