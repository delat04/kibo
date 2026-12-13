<script setup>
// Guided form: entity + network pick, collapsible field groups with progress, previous-month
// reference values, followersStart carry-over, deliverables and notes.
// Presentational: the page owns the draft and saving; this component emits user intents.
// Keyboard: Enter → next field (Shift+Enter previous), last field or Ctrl+Enter → next sheet.
import { ref } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import NetworkPick from './NetworkPick.vue'
import { FIELD, mLabel, mShort } from '@/domain/fields.js'
import { isNum, isExpr, fmtIn, fmt2 } from '@/domain/utils.js'

const props = defineProps({
  type: { type: String, required: true },
  groups: { type: Array, required: true },
  draft: { type: Object, required: true },        // { raw, errors, carry, notes, deliverables, prefilled }
  values: { type: Object, required: true },       // field → number | null | NaN
  openState: { type: Object, default: () => ({}) },
  entity: { type: String, default: '' },
  entities: { type: Array, default: () => [] },
  network: { type: String, default: '' },
  networks: { type: Array, default: () => [] },
  netStatus: { type: Object, default: () => ({}) },
  prevRec: { type: Object, default: null },
  prevMonth: { type: String, required: true },
  hasRecord: { type: Boolean, default: false },
  canWrite: { type: Boolean, default: true },
})
const emit = defineEmits(['input', 'blur', 'notes', 'deliverables', 'toggle', 'entity', 'network', 'copy-prev', 'clear', 'delete', 'parse-deliv', 'next', 'use-ref', 'accept-prefill', 'discard-prefill'])
const root = ref(null)

const isOpen = (g) => { const k = props.type + ':' + g.id; return k in props.openState ? props.openState[k] : !g.optional }
const filled = (g) => g.fields.filter(([k]) => isNum(props.values[k]) && !props.draft.errors[k]).length
const refVal = (k) => (props.prevRec && isNum(props.prevRec.f?.[k]) ? props.prevRec.f[k] : null)
const showExpr = (k) => { const s = props.draft.raw[k]; return !!s && isExpr(s) && isNum(props.values[k]) && !props.draft.errors[k] }

function inputs() { return [...(root.value?.querySelectorAll('.gf__g.is-open input[data-k]') ?? [])] }
function onKey(e) {
  if (e.key !== 'Enter') return
  e.preventDefault()
  if (e.ctrlKey || e.metaKey) { emit('next'); return }
  const all = inputs(), i = all.indexOf(e.target)
  const n = all[i + (e.shiftKey ? -1 : 1)]
  if (n) { n.focus(); n.select() } else if (!e.shiftKey) emit('next')
}
/** Focus the first empty field of the open groups (after switching sheet). */
function focusFirst() {
  const all = inputs()
  const first = all.find((i) => !i.value) || all[0]
  first?.focus({ preventScroll: true })
}
defineExpose({ focusFirst })
</script>

<template>
  <section ref="root" class="card gf">
    <div v-if="draft.prefilled" class="gf__ai" role="status">
      <Icon name="sparkle" :size="15" />
      <span>Valeurs proposées par l’assistant IA. Vérifiez-les : elles seront enregistrées à votre première modification.</span>
      <span class="spacer" />
      <button type="button" class="btn btn--sm btn--primary" :disabled="!canWrite" @click="emit('accept-prefill')"><Icon name="check" :size="14" /> Enregistrer</button>
      <button type="button" class="btn btn--sm btn--ghost" @click="emit('discard-prefill')">Ignorer</button>
    </div>

    <div class="gf__head">
      <label class="gf__ctl gf__ent">
        <span class="gf__lab">Entité</span>
        <select class="select" :value="entity" @change="emit('entity', $event.target.value)">
          <option v-for="e in entities" :key="e" :value="e">{{ e }}</option>
        </select>
      </label>
      <div v-if="type === 'social'" class="gf__ctl">
        <span class="gf__lab">Réseau</span>
        <NetworkPick :networks="networks" :model-value="network" :status="netStatus" @update:model-value="emit('network', $event)" />
      </div>
      <span class="spacer" />
      <div class="gf__acts">
        <span v-if="!canWrite" class="pill pill--outline">Lecture seule</span>
        <button type="button" class="btn btn--sm" :disabled="!prevRec || !canWrite"
                :title="prevRec ? `Reprendre le mois précédent : recopier les valeurs de ${mLabel(prevMonth)}` : 'Aucune fiche le mois précédent'"
                @click="emit('copy-prev')">
          <Icon name="copy" :size="14" /> Reprendre {{ mShort(prevMonth) }}
        </button>
        <button type="button" class="btn btn--sm" :disabled="!canWrite" title="Vider tous les champs" @click="emit('clear')"><Icon name="refresh" :size="14" /> Vider</button>
        <button type="button" class="btn btn--sm btn--icon btn--danger" :disabled="!hasRecord || !canWrite" aria-label="Supprimer la fiche" title="Supprimer la fiche" @click="emit('delete')"><Icon name="trash" :size="14" /></button>
      </div>
    </div>

    <div v-for="g in groups" :key="g.id" class="gf__g" :class="{ 'is-open': isOpen(g), 'is-done': filled(g) === g.fields.length }">
      <button type="button" class="gf__gh" :aria-expanded="isOpen(g)" :aria-controls="`gb_${g.id}`" @click="emit('toggle', g, !isOpen(g))">
        <span class="gf__ic"><Icon :name="g.icon" :size="17" /></span>
        <span class="gf__gt">
          <span class="gf__title">{{ g.title }}<span v-if="g.optional" class="pill pill--nodot pill--outline gf__opt">facultatif</span></span>
          <span class="gf__desc">{{ g.desc }}</span>
        </span>
        <span class="gf__meta">
          <span class="num">{{ filled(g) }}/{{ g.fields.length }}</span>
          <span class="meter gf__bar"><span class="meter__fill" :style="{ width: (filled(g) / g.fields.length) * 100 + '%' }" /></span>
          <Icon name="chevronDown" :size="15" class="gf__chev" />
        </span>
      </button>

      <div v-if="isOpen(g)" :id="`gb_${g.id}`" class="gf__fields">
        <div v-for="[k] in g.fields" :key="k" class="gf__f" :class="{ 'is-filled': isNum(values[k]) && !draft.errors[k] }">
          <label :for="`f_${k}`" class="gf__fl">
            <span>{{ FIELD[k].label }}</span>
            <span v-if="FIELD[k].unit" class="gf__unit num">{{ FIELD[k].unit }}</span>
          </label>
          <div class="gf__wrap">
            <input :id="`f_${k}`" class="input num" :data-k="k" :value="draft.raw[k] ?? ''"
                   inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="—"
                   :aria-invalid="!!draft.errors[k]" :aria-describedby="`h_${k}`" :disabled="!canWrite"
                   @input="emit('input', k, $event.target.value)" @keydown="onKey" @blur="emit('blur', k)" />
            <span v-if="showExpr(k)" class="gf__expr num">= {{ fmt2(values[k]) }}</span>
          </div>
          <div :id="`h_${k}`" class="gf__hint">
            <span class="gf__msg">
              <span v-if="draft.errors[k]" class="gf__err">{{ draft.errors[k] }}</span>
              <span v-else-if="draft.carry[k]" class="gf__carry"><Icon name="undo" :size="12" /> repris de {{ mLabel(draft.carry[k]) }}</span>
              <template v-else>{{ FIELD[k].hint }}</template>
            </span>
            <button v-if="refVal(k) != null" type="button" tabindex="-1" class="gf__ref"
                    :title="`Valeur de ${mLabel(prevMonth)} : cliquer pour la reprendre`" :disabled="!canWrite"
                    @click="emit('use-ref', k)">
              {{ mShort(prevMonth) }} <span class="num">{{ fmtIn(refVal(k)) }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="gf__extra">
      <div v-if="type === 'design'" class="field">
        <div class="gf__fl">
          <label for="fDeliv">Livrables du mois</label>
          <button type="button" class="btn btn--sm btn--ghost" :disabled="!canWrite" @click="emit('parse-deliv')"><Icon name="wand" :size="14" /> Détecter les types</button>
        </div>
        <textarea id="fDeliv" class="textarea" :value="draft.deliverables" :disabled="!canWrite"
                  placeholder="Ex. 10 posts + charte graphique + 2 reels + carte de visite"
                  @input="emit('deliverables', $event.target.value)" />
        <span class="field__hint">Décrivez les livrables : « Détecter les types » remplit automatiquement les compteurs de production.</span>
      </div>
      <div class="field">
        <label for="fNotes" class="gf__fl">Notes & commentaires</label>
        <textarea id="fNotes" class="textarea" :value="draft.notes" :disabled="!canWrite"
                  placeholder="Contexte, campagne, événement particulier…" @input="emit('notes', $event.target.value)" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.gf { display: flex; flex-direction: column; gap: var(--sp-3); }

.gf__ai { display: flex; align-items: center; gap: var(--sp-2) var(--sp-3); flex-wrap: wrap; padding: 10px 12px; border-radius: var(--r-md); background: var(--accent-soft); border: 1px solid var(--accent-line); color: var(--accent-ink); font-size: var(--t-label); }

.gf__head { display: flex; gap: var(--sp-3) var(--sp-4); align-items: flex-end; flex-wrap: wrap; padding-bottom: var(--sp-4); border-bottom: 1px solid var(--line); }
.gf__ctl { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.gf__ent { min-width: 200px; }
.gf__lab { font-size: var(--t-label); color: var(--text-3); }
.gf__acts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }

.gf__g { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); }
.gf__gh { width: 100%; display: flex; align-items: center; gap: var(--sp-3); padding: 12px 14px; text-align: left; border-radius: var(--r-md); transition: background var(--d-1); }
.gf__gh:hover { background: var(--surface-2); }
.gf__ic { width: 34px; height: 34px; border-radius: var(--r-sm); display: grid; place-items: center; background: var(--surface-2); color: var(--text-2); flex: none; transition: background var(--d-2), color var(--d-2); }
.gf__g.is-done .gf__ic { background: var(--accent-soft); color: var(--accent-ink); }
.gf__gt { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
.gf__title { font-size: var(--t-sm); display: inline-flex; align-items: center; gap: 8px; }
.gf__opt { height: 18px; font-size: 10.5px; padding: 0 8px; }
.gf__desc { font-size: var(--t-label); color: var(--text-3); }
.gf__meta { margin-left: auto; display: flex; align-items: center; gap: 10px; font-size: var(--t-xs); color: var(--text-3); flex: none; }
.gf__bar { width: 64px; height: 6px; }
.gf__bar .meter__fill { display: block; background: var(--accent); }
.gf__g.is-done .gf__bar .meter__fill { background: var(--ink); }
.gf__chev { color: var(--text-4); transition: transform var(--d-2) var(--ease); }
.gf__g.is-open .gf__chev { transform: rotate(180deg); }

.gf__fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px var(--sp-4); padding: 4px 14px 16px; }
.gf__f { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.gf__fl { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: var(--t-label); color: var(--text-2); }
.gf__unit { font-size: var(--t-xs); color: var(--text-4); }
.gf__wrap { position: relative; }
.gf .gf__wrap .input { text-align: left; background: var(--surface-2); border-color: var(--line); padding-right: 88px; }
.gf .gf__f.is-filled .input { background: var(--surface); border-color: var(--line-3); }
.gf .gf__wrap .input:focus { background: var(--surface); border-color: var(--accent); }
.gf .gf__wrap .input[aria-invalid='true'] { border-color: var(--bad); background: var(--bad-soft); }
.gf__expr { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); font-size: var(--t-xs); color: var(--accent-ink); background: var(--accent-soft); padding: 2px 8px; border-radius: var(--r-pill); pointer-events: none; white-space: nowrap; }

.gf__hint { display: flex; align-items: flex-start; gap: 8px; min-height: 16px; font-size: var(--t-xs); line-height: 1.35; color: var(--text-4); }
.gf__msg { flex: 1; min-width: 0; }
.gf__err { color: var(--bad); }
.gf__carry { display: inline-flex; align-items: center; gap: 4px; color: var(--accent-ink); background: var(--accent-soft); border-radius: var(--r-pill); padding: 1px 8px; }
.gf__ref { margin-left: auto; flex: none; display: inline-flex; align-items: center; gap: 5px; padding: 0 7px; height: 18px; border-radius: var(--r-pill); border: 1px solid var(--line); color: var(--text-3); font-size: var(--t-xs); white-space: nowrap; transition: border-color var(--d-1), color var(--d-1); }
.gf__ref:hover:not(:disabled) { border-color: var(--line-3); color: var(--text); }

.gf__extra { display: flex; flex-direction: column; gap: var(--sp-3); padding-top: var(--sp-2); }

@container main (max-width: 640px) {
  .gf__fields { grid-template-columns: minmax(0, 1fr); }
  .gf__ent { min-width: 0; flex: 1 1 100%; }
  .gf__bar { display: none; }
}
</style>
