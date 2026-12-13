<script setup>
// Live results of the sheet being typed: completeness ring, KPI counts, consistency warnings,
// every KPI of the type with its formula (live numbers), target and status. "Fiche suivante" + AI.
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { KPIS, targetText, formulaText, STATUS_TXT } from '@/domain/kpis.js'
import { kpiDetail, kpiValue, statusFor, resolveTarget } from '@/domain/aggregate.js'
import { mLabel } from '@/domain/fields.js'
import { isNum, fmtU } from '@/domain/utils.js'

const props = defineProps({
  type: { type: String, required: true },
  draftRec: { type: Object, required: true },      // { type, month, member, entity, network, f }
  prevRec: { type: Object, default: null },
  ctx: { type: Object, required: true },           // targetCtx + member
  completeness: { type: Number, default: 0 },      // 0–1
  warnings: { type: Array, default: () => [] },
  saveState: { type: String, default: '' },        // '' | 'saving' | 'saved' | 'invalid'
  canWrite: { type: Boolean, default: true },
  showAll: { type: Boolean, default: false },
})
const emit = defineEmits(['next', 'ask', 'toggle-all'])

const rows = computed(() => KPIS.filter((k) => k.scope === props.type && !k.stock).map((k) => {
  const d = kpiDetail(k, [props.draftRec])
  const p = props.prevRec ? kpiValue(k, [props.prevRec]) : null
  const st = statusFor(k.key, d.v, p, props.ctx)
  return { k, v: d.v, s: d.s, st, target: targetText(resolveTarget(k.key, props.ctx), k.unit) }
}))
const counts = computed(() => ({
  ok: rows.value.filter((r) => r.st === 'ok').length,
  bad: rows.value.filter((r) => r.st === 'bad').length,
  na: rows.value.filter((r) => r.st === 'na').length,
}))
const visible = computed(() => rows.value.filter((r) => props.showAll || r.st !== 'na'))
const PILL = { ok: 'pill--ok', warn: 'pill--warn', bad: 'pill--bad', info: 'pill--info', na: '' }

const R = 26, C = 2 * Math.PI * R
const dash = computed(() => `${(C * Math.max(0, Math.min(1, props.completeness))).toFixed(1)} ${C.toFixed(1)}`)
const sub = computed(() => `${props.draftRec.entity}${props.type === 'social' ? ' · ' + props.draftRec.network : ''} · ${mLabel(props.draftRec.month)}`)
</script>

<template>
  <section class="card kp">
    <header class="card__head kp__head">
      <div class="kp__ht">
        <h3 class="card__title">Résultats calculés</h3>
        <p class="card__sub truncate">{{ sub }}</p>
      </div>
      <span v-if="!canWrite" class="pill pill--outline">Lecture seule</span>
      <span v-else-if="saveState === 'saving'" class="pill pill--nodot kp__saving"><span class="spinner" /> Enregistrement…</span>
      <span v-else-if="saveState === 'saved'" class="pill pill--ok">Enregistré</span>
      <span v-else-if="saveState === 'invalid'" class="pill pill--bad">À corriger</span>
      <span v-else class="pill pill--accent">Auto-enregistré</span>
    </header>

    <div class="kp__ring">
      <svg class="kp__svg" viewBox="0 0 64 64" role="img" :aria-label="`Complétude ${Math.round(completeness * 100)} %`">
        <circle cx="32" cy="32" :r="R" class="kp__track" />
        <circle cx="32" cy="32" :r="R" class="kp__arc" :stroke-dasharray="dash" transform="rotate(-90 32 32)" />
        <text x="32" y="36" text-anchor="middle" class="kp__pct">{{ Math.round(completeness * 100) }}%</text>
      </svg>
      <div class="kp__sum">
        <div><span class="num kp__big">{{ counts.ok }}</span> <span class="muted">KPI atteint{{ counts.ok > 1 ? 's' : '' }}</span></div>
        <div class="kp__small">{{ counts.bad }} à améliorer · {{ counts.na }} en attente de données</div>
        <div class="kp__small">Anneau : complétude des champs essentiels</div>
      </div>
    </div>

    <ul v-if="warnings.length" class="kp__warn">
      <li v-for="w in warnings" :key="w"><Icon name="alert" :size="14" /><span>{{ w }}</span></li>
    </ul>

    <div class="kp__list">
      <div v-for="r in visible" :key="r.k.key" class="kp__row">
        <span class="kp__name">{{ r.k.label }}</span>
        <span class="kp__val num" :class="{ 'is-na': !isNum(r.v) }">{{ fmtU(r.v, r.k.unit) }}</span>
        <span class="kp__formula num">{{ isNum(r.v) ? formulaText(r.k, r.s) + ' = ' + fmtU(r.v, r.k.unit) : formulaText(r.k, {}, false) }}</span>
        <span class="kp__meta">
          <span class="kp__target">Objectif : {{ r.target }}{{ r.k.goal ? ' · ' + r.k.goal : '' }}</span>
          <span class="pill" :class="PILL[r.st]">{{ STATUS_TXT[r.st] }}</span>
        </span>
      </div>
      <p v-if="!visible.length" class="kp__empty">Commencez la saisie : les indicateurs apparaissent ici au fur et à mesure.</p>
    </div>
    <button v-if="counts.na" type="button" class="btn btn--sm btn--ghost kp__more" @click="emit('toggle-all')">
      {{ showAll ? 'Masquer' : 'Afficher' }} les {{ counts.na }} indicateurs sans données
    </button>

    <div class="kp__acts">
      <button type="button" class="btn btn--primary" @click="emit('next')">
        Fiche suivante <Icon name="arrowRight" :size="14" /><span class="kp__kbd">Ctrl ↵</span>
      </button>
      <button type="button" class="btn btn--ai" @click="emit('ask')"><Icon name="sparkle" /> Demander à l’IA</button>
    </div>
  </section>
</template>

<style scoped>
.kp { display: flex; flex-direction: column; }
.kp__head { margin-bottom: var(--sp-3); align-items: center; }
.kp__ht { flex: 1; min-width: 0; }
.kp__saving { gap: 6px; }
.kp__saving .spinner { width: 11px; height: 11px; }

.kp__ring { display: flex; gap: 14px; align-items: center; padding: 4px 0 14px; border-bottom: 1px solid var(--line); }
.kp__svg { width: 64px; height: 64px; flex: none; }
.kp__track { fill: none; stroke: var(--surface-2); stroke-width: 7; }
.kp__arc { fill: none; stroke: var(--accent); stroke-width: 7; stroke-linecap: round; transition: stroke-dasharray var(--d-4) var(--ease); }
.kp__pct { font-family: var(--mono); font-size: 13px; font-weight: var(--w-light); fill: var(--text); }
.kp__sum { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kp__big { font-size: var(--t-lg); letter-spacing: -0.03em; }
.kp__small { font-size: var(--t-xs); color: var(--text-3); }

.kp__warn { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.kp__warn li { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: var(--r-sm); background: var(--accent-2-soft); color: var(--bad); font-size: var(--t-label); line-height: 1.35; }
.kp__warn li :deep(svg) { margin-top: 1px; }

.kp__list { display: flex; flex-direction: column; max-height: calc(100vh - 420px); min-height: 160px; overflow: auto; margin-right: -8px; padding-right: 8px; }
.kp__row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 10px; padding: 10px 0; border-bottom: 1px solid var(--line); align-items: center; }
.kp__row:last-child { border-bottom: 0; }
.kp__name { font-size: var(--t-label); line-height: 1.3; }
.kp__val { font-size: var(--t-md); text-align: right; }
.kp__val.is-na { color: var(--text-4); }
.kp__formula { grid-column: 1 / -1; font-size: var(--t-xs); color: var(--text-3); line-height: 1.4; word-break: break-word; }
.kp__meta { grid-column: 1 / -1; display: flex; gap: 6px; align-items: center; justify-content: space-between; }
.kp__target { font-size: var(--t-xs); color: var(--text-3); min-width: 0; }
.kp__empty { padding: 14px 0; font-size: var(--t-label); color: var(--text-3); }
.kp__more { align-self: flex-start; margin-top: 6px; }

.kp__acts { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
.kp__kbd { margin-left: 4px; font-family: var(--mono); font-size: var(--t-xs); opacity: .6; }

@container main (max-width: 900px) {
  .kp__list { max-height: none; }
}
</style>
