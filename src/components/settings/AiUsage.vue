<script setup>
// Réglages › Consommation IA — tokens and cost of every Claude call (public.agent_usage, via agent_usage_stats),
// plus the OpenRouter balance (admins only, fetched server-side by agent-actions so the API key never reaches the browser).
// Cost = OpenRouter credits + what Anthropic billed on the BYOK key. Amounts in USD, the billing currency.
import { ref, computed, watch } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAuth } from '@/stores/auth.js'
import { supabase, isCloud, functionsUrl } from '@/lib/supabase.js'
import { baseOptions, merge } from '@/lib/chartTheme.js'

const auth = useAuth()
const isAdmin = computed(() => auth.can('settings.write'))
const PERIODS = [[7, '7 jours'], [30, '30 jours'], [90, '90 jours'], [null, 'Tout']]
const days = ref(30)
const stats = ref(null)
const balance = ref(null)
const loading = ref(false)
const error = ref('')

async function load() {
  if (!isCloud) return
  loading.value = true; error.value = ''
  const { data, error: e } = await supabase.rpc('agent_usage_stats', { p_days: days.value })
  if (e) error.value = e.message; else stats.value = data
  loading.value = false
}
async function loadBalance() {
  if (!isCloud || !isAdmin.value || !functionsUrl) return
  try {
    const r = await fetch(`${functionsUrl}/agent-actions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token()}` },
      body: JSON.stringify({ op: 'openrouter_balance' }),
    })
    if (r.ok) balance.value = await r.json()
  } catch { /* balance is optional */ }
}
watch(days, load, { immediate: true })
loadBalance()

/* ── formatting ── */
const usd = (v) => {
  const n = +v || 0
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: n !== 0 && Math.abs(n) < 1 ? 4 : 2 }).format(n)
}
const int = (v) => Math.round(+v || 0).toLocaleString('fr-FR')
const tok = (v) => {
  const n = +v || 0
  if (n >= 1e6) return `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} M`
  if (n >= 1e4) return `${Math.round(n / 1e3).toLocaleString('fr-FR')} k`
  return int(n)
}
const MODEL = { 'anthropic/claude-opus-5.5': 'Claude Opus 5.5', 'anthropic/claude-sonnet-5.5': 'Claude Sonnet 5.5', 'anthropic/claude-haiku-5.5': 'Claude Haiku 5.5' }
const modelName = (m) => MODEL[m] || String(m).replace(/^anthropic\//, '')
const SOURCE = { master: ['Agent principal', 'Conversations (Opus)'], worker: ['Workers', 'Tâches en arrière-plan'], summary: ['Résumés', 'Compression des longues conversations'] }

const t = computed(() => stats.value?.totals ?? null)
const perThread = computed(() => (t.value?.threads ? t.value.cost / t.value.threads : 0))
const empty = computed(() => t.value && !t.value.calls)
const share = (v) => (t.value?.cost ? Math.round((+v / t.value.cost) * 100) : 0)

/* daily cost chart (every day of the period, zero-filled) */
const daySeries = computed(() => {
  const rows = stats.value?.by_day ?? []
  if (!rows.length) return { cats: [], cost: [], tokens: [] }
  const map = Object.fromEntries(rows.map((r) => [r.day, r]))
  const start = new Date(`${days.value ? new Date(Date.now() - (days.value - 1) * 864e5).toISOString().slice(0, 10) : rows[0].day}T12:00:00`)
  const cats = [], cost = [], tokens = []
  for (let d = start; d <= new Date(); d = new Date(d.getTime() + 864e5)) {
    const k = d.toISOString().slice(0, 10), r = map[k]
    cats.push(d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))
    cost.push(r ? +(+r.cost).toFixed(4) : 0)
    tokens.push(r ? (+r.prompt || 0) + (+r.completion || 0) : 0)
  }
  return { cats, cost, tokens }
})
const chartOpts = computed(() => merge(baseOptions({ type: 'bar', categories: daySeries.value.cats, colors: ['#97865c'] }), {
  yaxis: { labels: { formatter: (v) => usd(v) } },
  tooltip: { y: { formatter: (v, { dataPointIndex: i }) => `${usd(v)} · ${tok(daySeries.value.tokens[i])} tokens` } },
  plotOptions: { bar: { columnWidth: daySeries.value.cats.length > 40 ? '80%' : '55%', borderRadius: 2 } },
  xaxis: { tickAmount: Math.min(10, daySeries.value.cats.length), labels: { rotate: 0, hideOverlappingLabels: true } },
  dataLabels: { enabled: false },
}))

/* OpenRouter account */
const b = computed(() => balance.value)
const creditsLeft = computed(() => (b.value?.credits ? b.value.credits.total_credits - b.value.credits.total_usage : null))
const lowCredits = computed(() => creditsLeft.value != null && b.value.credits.total_credits > 0 && creditsLeft.value / b.value.credits.total_credits < 0.15)
</script>

<template>
  <EmptyState v-if="!isCloud" icon="sparkle" title="Disponible en mode cloud" text="La consommation de l’agent est mesurée côté serveur (Supabase)." />
  <div v-else class="ai">
    <div class="ai__bar">
      <div class="seg" v-glide role="tablist" aria-label="Période">
        <button v-for="[d, l] in PERIODS" :key="String(d)" :class="{ 'is-on': days === d }" role="tab" :aria-selected="days === d" @click="days = d">{{ l }}</button>
      </div>
      <span class="muted ai__scope">{{ isAdmin ? 'Tout l’espace de travail' : 'Votre consommation' }} · montants en dollars US (facturation OpenRouter / Anthropic)</span>
      <button class="btn btn--ghost btn--sm" :disabled="loading" @click="load(); loadBalance()"><Icon name="refresh" :size="14" />Actualiser</button>
    </div>

    <p v-if="error" class="pill pill--bad">{{ error }}</p>

    <!-- headline numbers -->
    <div class="grid grid--4 ai__tiles">
      <section class="card ai__tile">
        <span class="card__sub">Coût total</span>
        <span class="kpi-value">{{ t ? usd(t.cost) : '–' }}</span>
        <span v-if="t && t.cost" class="ai__hint">Anthropic {{ usd(t.upstream) }} · OpenRouter {{ usd(t.openrouter) }}</span>
      </section>
      <section class="card ai__tile">
        <span class="card__sub">Tokens</span>
        <span class="kpi-value">{{ t ? tok(+t.prompt + +t.completion) : '–' }}</span>
        <span v-if="t" class="ai__hint">entrée {{ tok(t.prompt) }} · sortie {{ tok(t.completion) }}<template v-if="+t.cached"> · cache {{ tok(t.cached) }}</template></span>
      </section>
      <section class="card ai__tile">
        <span class="card__sub">Appels à Claude</span>
        <span class="kpi-value">{{ t ? int(t.calls) : '–' }}</span>
        <span v-if="t" class="ai__hint">{{ int(t.threads) }} conversation(s) · {{ int(t.tasks) }} tâche(s)</span>
      </section>
      <section class="card ai__tile">
        <span class="card__sub">Coût moyen / conversation</span>
        <span class="kpi-value">{{ t && t.threads ? usd(perThread) : '–' }}</span>
        <span v-if="t && t.calls" class="ai__hint">{{ usd(t.cost / t.calls) }} par appel</span>
      </section>
    </div>

    <p v-if="t && +t.unpriced" class="ai__note"><Icon name="info" :size="14" />{{ int(t.unpriced) }} appel(s) antérieur(s) à la mesure des coûts : tokens comptés, coût non connu.</p>

    <section v-if="empty" class="card"><EmptyState icon="sparkle" title="Aucune utilisation sur cette période" text="Chaque question posée à l’agent apparaîtra ici avec ses tokens et son coût." /></section>

    <template v-else-if="t">
      <section class="card">
        <header class="card__head"><div><h3 class="card__title">Coût par jour</h3><p class="card__sub">Survolez une barre pour voir les tokens du jour</p></div></header>
        <apexchart type="bar" height="220" :options="chartOpts" :series="[{ name: 'Coût', data: daySeries.cost }]" />
      </section>

      <div class="ai__split">
        <section class="card" style="padding: 0">
          <header class="card__head ai__th"><div><h3 class="card__title">Par modèle</h3></div></header>
          <table class="table">
            <thead><tr><th>Modèle</th><th class="r">Appels</th><th class="r">Entrée</th><th class="r">Sortie</th><th class="r">Coût</th></tr></thead>
            <tbody>
              <tr v-for="m in stats.by_model" :key="m.model">
                <td>{{ modelName(m.model) }}</td><td class="r num">{{ int(m.calls) }}</td><td class="r num">{{ tok(m.prompt) }}</td><td class="r num">{{ tok(m.completion) }}</td>
                <td class="r num">{{ usd(m.cost) }} <span class="dim">{{ share(m.cost) }} %</span></td>
              </tr>
            </tbody>
          </table>
        </section>
        <section class="card" style="padding: 0">
          <header class="card__head ai__th"><div><h3 class="card__title">Par usage</h3></div></header>
          <table class="table">
            <thead><tr><th>Usage</th><th class="r">Appels</th><th class="r">Tokens</th><th class="r">Coût</th></tr></thead>
            <tbody>
              <tr v-for="s in stats.by_source" :key="s.source">
                <td><span class="ai__src">{{ (SOURCE[s.source] || [s.source])[0] }}<span class="dim">{{ (SOURCE[s.source] || [])[1] }}</span></span></td>
                <td class="r num">{{ int(s.calls) }}</td><td class="r num">{{ tok(+s.prompt + +s.completion) }}</td>
                <td class="r num">{{ usd(s.cost) }} <span class="dim">{{ share(s.cost) }} %</span></td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>

      <section v-if="isAdmin && stats.by_user.length" class="card" style="padding: 0">
        <header class="card__head ai__th"><div><h3 class="card__title">Par utilisateur</h3></div></header>
        <table class="table">
          <thead><tr><th>Utilisateur</th><th class="r">Appels</th><th class="r">Tokens</th><th class="r">Coût</th><th style="width: 30%"></th></tr></thead>
          <tbody>
            <tr v-for="u in stats.by_user" :key="u.user_id || 'x'">
              <td>{{ u.name }}</td><td class="r num">{{ int(u.calls) }}</td><td class="r num">{{ tok(u.tokens) }}</td><td class="r num">{{ usd(u.cost) }}</td>
              <td><div class="meter"><div class="meter__fill" :style="{ width: share(u.cost) + '%' }" /></div></td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>

    <!-- OpenRouter account (admins) -->
    <section v-if="isAdmin" class="card">
      <header class="card__head">
        <div><h3 class="card__title">Compte OpenRouter</h3><p class="card__sub">Soldes en direct de la clé utilisée par l’agent{{ b ? ` · ${new Date(b.fetched_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '' }}</p></div>
        <span v-if="lowCredits" class="pill pill--warn">Crédits bientôt épuisés</span>
      </header>
      <p v-if="!b" class="muted">Chargement…</p>
      <div v-else class="grid grid--3 ai__acc">
        <div v-if="b.credits">
          <span class="card__sub">Crédits restants</span>
          <span class="kpi-value kpi-value--md">{{ usd(creditsLeft) }}</span>
          <span class="ai__hint">{{ usd(b.credits.total_usage) }} utilisés sur {{ usd(b.credits.total_credits) }} achetés</span>
          <div class="meter ai__meter"><div class="meter__fill" :style="{ width: Math.min(100, (b.credits.total_usage / (b.credits.total_credits || 1)) * 100) + '%' }" /></div>
        </div>
        <div v-if="b.key">
          <span class="card__sub">Clé API · ce mois</span>
          <span class="kpi-value kpi-value--md">{{ usd(b.key.usage_monthly) }}</span>
          <span class="ai__hint">aujourd’hui {{ usd(b.key.usage_daily) }} · 7 j {{ usd(b.key.usage_weekly) }}<template v-if="b.key.limit != null"> · limite {{ usd(b.key.limit) }}, reste {{ usd(b.key.limit_remaining) }}</template></span>
        </div>
        <div v-if="b.key && b.key.byok_usage != null">
          <span class="card__sub">Facturé par Anthropic (BYOK) · ce mois</span>
          <span class="kpi-value kpi-value--md">{{ usd(b.key.byok_usage_monthly) }}</span>
          <span class="ai__hint">depuis la création de la clé {{ usd(b.key.byok_usage) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ai { display: flex; flex-direction: column; gap: var(--sp-4); }
.ai__bar { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
.ai__scope { font-size: var(--t-label); margin-right: auto; }
.ai__tile { display: flex; flex-direction: column; gap: 8px; }
.ai__hint { font-size: var(--t-xs); color: var(--text-3); }
.ai__note { display: flex; align-items: center; gap: 8px; margin: 0; font-size: var(--t-label); color: var(--text-3); }
.ai__split { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); align-items: start; }
.ai__th { padding: var(--sp-5) var(--sp-5) var(--sp-2); }
.ai__src { display: flex; flex-direction: column; }
.ai__src .dim { font-size: var(--t-xs); }
.ai__acc > div { display: flex; flex-direction: column; gap: 6px; }
.ai__meter { margin-top: 4px; }
.r { text-align: right; }
@container main (max-width: 900px) { .ai__split { grid-template-columns: 1fr; } }
@container main (max-width: 760px) { .ai__tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
