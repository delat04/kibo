<script setup>
// Progress matrix entity × network for the month. Clicking a cell opens that sheet.
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { mLabel } from '@/domain/fields.js'

const props = defineProps({
  model: { type: Object, required: true },     // matrixModel()
  type: { type: String, required: true },
  month: { type: String, required: true },
  member: { type: String, default: '' },
  entity: { type: String, default: '' },
  network: { type: String, default: '' },
  allEnts: { type: Boolean, default: false },
})
const emit = defineEmits(['select', 'toggle-ents'])

const waiting = computed(() => props.model.expected)
const isCur = (e, c) => e === props.entity && (props.type === 'design' || c.n === props.network)
const ST = { full: 'complète', partial: 'en cours', expected: 'à saisir', blank: 'nouvelle fiche' }
const aria = (e, c) => `${e}${props.type === 'social' ? ' · ' + c.label : ''} : ${ST[c.st]}${c.st === 'partial' ? ' (' + Math.round(c.c * 100) + ' %)' : ''}`
</script>

<template>
  <section class="card pm">
    <header class="card__head">
      <div>
        <h3 class="card__title">Progression · {{ mLabel(month) }}</h3>
        <p class="card__sub">
          {{ member }} · <span class="num">{{ model.done }}</span> complète{{ model.done > 1 ? 's' : '' }},
          <span class="num">{{ model.partial }}</span> en cours,
          <span class="num">{{ waiting }}</span> attendue{{ waiting > 1 ? 's' : '' }} d’après les mois précédents
        </p>
      </div>
      <div class="card__actions">
        <button type="button" class="btn btn--sm btn--ghost" :aria-pressed="allEnts" @click="emit('toggle-ents')">
          {{ allEnts ? 'Mes entités' : 'Toutes les entités' }}
        </button>
      </div>
    </header>

    <div class="pm__wrap">
      <table class="pm__t">
        <thead>
          <tr><th /><th v-for="c in model.cols" :key="c" scope="col">{{ c }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in model.rows" :key="r.e">
            <th scope="row" class="pm__ent">{{ r.e }}</th>
            <td v-for="c in r.cells" :key="c.label">
              <button type="button" class="pm__c" :class="[`is-${c.st}`, { 'is-cur': isCur(r.e, c) }]"
                      :aria-current="isCur(r.e, c) ? 'true' : undefined" :aria-label="aria(r.e, c)" :title="aria(r.e, c)"
                      @click="emit('select', r.e, c.n)">
                <Icon v-if="c.st === 'full'" name="check" :size="14" />
                <span v-else-if="c.st === 'partial'" class="num">{{ Math.round(c.c * 100) }} %</span>
                <span v-else-if="c.st === 'expected'">à saisir</span>
                <Icon v-else name="plus" :size="13" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pm__legend">
      <span><i class="pm__sw is-full" />Complète</span>
      <span><i class="pm__sw is-partial" />En cours</span>
      <span><i class="pm__sw is-expected" />Attendue</span>
      <span><i class="pm__sw is-blank" />Nouvelle</span>
    </div>
  </section>
</template>

<style scoped>
.pm .card__head { margin-bottom: var(--sp-3); }
.pm__wrap { overflow-x: auto; margin: 0 -4px; }
.pm__t { border-collapse: separate; border-spacing: 4px; width: 100%; }
.pm__t thead th { font-size: var(--t-xs); color: var(--text-3); text-align: left; padding: 0 6px 2px; white-space: nowrap; font-weight: var(--w); }
.pm__ent { font-size: var(--t-label); text-align: left; white-space: nowrap; padding-right: var(--sp-3); font-weight: var(--w); color: var(--text); }
.pm__t td { padding: 0; }

.pm__c {
  width: 100%; min-width: 72px; height: 32px; border-radius: var(--r-xs);
  display: flex; align-items: center; justify-content: center; gap: 5px;
  font-size: var(--t-xs); color: var(--text-4);
  border: 1px dashed var(--line-3); background: var(--surface);
  transition: border-color var(--d-1), color var(--d-1), background var(--d-1);
}
.pm__c:hover { border-color: var(--text-4); color: var(--text-2); }
.pm__c.is-expected { border: 1px solid var(--line); background: var(--surface-2); color: var(--text-3); }
.pm__c.is-partial { border: 1px solid var(--accent-line); background: var(--accent-soft); color: var(--accent-ink); }
.pm__c.is-full { border: 1px solid var(--ink); background: var(--ink); color: var(--text-on-ink); }
.pm__c.is-full:hover { background: color-mix(in oklab, var(--ink) 86%, white); }
.pm__c.is-cur { outline: 1.5px solid var(--accent); outline-offset: 2px; }
.pm__c:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 2px; }

.pm__legend { display: flex; gap: var(--sp-4); flex-wrap: wrap; margin-top: var(--sp-2); font-size: var(--t-xs); color: var(--text-3); }
.pm__legend span { display: inline-flex; align-items: center; gap: 6px; }
.pm__sw { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.pm__sw.is-full { background: var(--ink); }
.pm__sw.is-partial { background: var(--accent-soft); border: 1px solid var(--accent-line); }
.pm__sw.is-expected { background: var(--surface-2); border: 1px solid var(--line-2); }
.pm__sw.is-blank { border: 1px dashed var(--line-3); }
</style>
