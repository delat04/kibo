<script setup>
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import FilterBar from '@/components/layout/FilterBar.vue'
import ChartCard from '@/components/charts/ChartCard.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAnalysis } from '@/composables/useAnalysis.js'
import { memberSummary } from '@/domain/aggregate.js'
import { fmt0, fmt1, initials, isNum } from '@/domain/utils.js'

const A = useAnalysis()
const rows = computed(() => {
  const s = A.sel.value
  const recs = [...s.soc, ...s.des], prev = s.socPrev || s.desPrev ? [...(s.socPrev ?? []), ...(s.desPrev ?? [])] : null
  const names = A.data.memberList.filter((n) => !A.filters.members.length || A.filters.members.includes(n))
  return names.map((n) => ({ ...memberSummary(n, recs, prev, A.data.targetCtx, { derive: A.data.derive }), role: A.data.members.find((m) => m.name === n)?.role ?? '' }))
    .filter((r) => r.records > 0).sort((a, b) => (b.score.score ?? -1) - (a.score.score ?? -1))
})
const load = computed(() => ({ cats: rows.value.map((r) => r.member), series: [{ name: 'Publications', data: rows.value.map((r) => r.posts ?? 0) }, { name: 'Visuels', data: rows.value.map((r) => r.visuals ?? 0) }] }))
const tone = (s) => (s == null ? '' : s >= 80 ? 'ok' : s >= 60 ? 'warn' : 'bad')
const ask = (m) => window.dispatchEvent(new CustomEvent('kibo:ask-agent', { detail: { kind: 'member', id: m.member, title: m.member, data: { score: m.score.score, posts: m.posts, visuals: m.visuals, engagement: m.engagement }, prompt: `Fais le point sur ${m.member} : objectifs individuels, points forts, points à améliorer.` } }))
</script>

<template>
  <div class="team">
    <FilterBar />
    <EmptyState v-if="!rows.length" icon="team" title="Aucune fiche pour ces filtres" text="Élargissez la période ou saisissez des fiches pour voir la charge et la performance de l’équipe." />
    <template v-else>
      <section class="card" style="padding: 0">
        <div class="table-wrap" style="border: 0">
          <table class="table">
            <thead><tr><th>Membre</th><th>Score</th><th class="r">Fiches</th><th class="r">Publications</th><th class="r">Visuels</th><th class="r">Engagement</th><th class="r">Complétude</th><th class="r">Entités</th><th></th></tr></thead>
            <tbody>
              <tr v-for="r in rows" :key="r.member" :data-focus-id="`member:${r.member}`">
                <td>
                  <button class="tm" @click="A.filters.set({ members: [r.member] })" title="Filtrer sur ce membre">
                    <span class="tm__av">{{ initials(r.member) }}</span>
                    <span class="tm__n"><span>{{ r.member }}</span><span class="dim">{{ r.role || '—' }}</span></span>
                  </button>
                </td>
                <td style="min-width: 160px">
                  <div class="row"><div class="meter" style="flex: 1; height: 6px"><div class="meter__fill" :class="{ 'meter__fill--hatch': tone(r.score.score) !== 'ok' }" :style="{ width: (r.score.score ?? 0) + '%' }" /></div>
                    <span class="num" style="width: 34px; text-align: right">{{ r.score.score ?? '—' }}</span></div>
                </td>
                <td class="r num">{{ r.records }}</td>
                <td class="r num">{{ fmt0(r.posts) }}</td>
                <td class="r num">{{ fmt0(r.visuals) }}</td>
                <td class="r num">{{ isNum(r.engagement) ? fmt1(r.engagement) + ' %' : '—' }}</td>
                <td class="r"><span class="pill" :class="r.completeness >= 95 ? 'pill--ok' : r.completeness >= 70 ? 'pill--warn' : 'pill--bad'">{{ fmt0(r.completeness) }} %</span></td>
                <td class="r num">{{ r.entities }}</td>
                <td class="r"><button class="btn btn--ghost btn--icon btn--sm" aria-label="Analyser avec l’IA" @click="ask(r)"><Icon name="sparkle" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <ChartCard id="team-load" title="Charge par membre" sub="Publications et visuels sur la période" type="bar" stacked :categories="load.cats" :series="load.series" :height="300" :kpis="['posts', 'd_visuals']" />
    </template>
  </div>
</template>

<style scoped>
.team { display: flex; flex-direction: column; gap: var(--sp-4); }
.tm { display: flex; align-items: center; gap: 10px; text-align: left; }
.tm__av { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--linen); font-size: var(--t-xs); flex: none; }
.tm__n { display: flex; flex-direction: column; line-height: 1.3; }
.tm__n .dim { font-size: var(--t-xs); }
</style>
