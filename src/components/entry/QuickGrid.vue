<script setup>
// Quick grid: one row per account (entity × network) — or per entity for design — for the month,
// inline cells, live KPI columns (GRID_CALC). Arrows / Enter move between cells, a block copied from
// Excel can be pasted, rows autosave (debounced, merge:false so hidden columns are kept).
import { ref, reactive, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useData } from '@/stores/data.js'
import { useToasts } from '@/stores/toasts.js'
import { FIELD, FIELDS_OF, GRID_COLS, GRID_CALC, fullFields, validateValue, mLabel } from '@/domain/fields.js'
import { KPI } from '@/domain/kpis.js'
import { kpiValue, statusFor, previousSocial } from '@/domain/aggregate.js'
import { evalExpr, isExpr, fmtIn, fmtU, isNum } from '@/domain/utils.js'
import { gridKeys, readPref, writePref } from './entryModel.js'

const props = defineProps({
  type: { type: String, required: true },
  month: { type: String, required: true },
  member: { type: String, required: true },
  ctx: { type: Object, required: true },        // targetCtx + member
  canWrite: { type: Boolean, default: true },
})
const emit = defineEmits(['open'])
const data = useData(), toasts = useToasts()

const colMode = ref(readPref('kibo.entry.cols', 'core'))
watch(colMode, (v) => writePref('kibo.entry.cols', v))
const extras = ref(readPref('kibo.entry.extra', []))
watch(extras, (v) => writePref('kibo.entry.extra', v.slice(-60)), { deep: true })

const cols = computed(() => (colMode.value === 'all' ? FIELDS_OF[props.type] : GRID_COLS[props.type]))
const calc = computed(() => GRID_CALC[props.type])
const social = computed(() => props.type === 'social')

const rows = computed(() => gridKeys({
  records: data.records, type: props.type, month: props.month, member: props.member,
  extras: extras.value, entities: data.entities, networks: data.networks,
}).map((x) => ({
  ...x,
  rec: data.findSlot({ type: props.type, month: props.month, member: props.member, entity: x.e, network: x.n }) ?? null,
  carry: social.value ? previousSocial(data.records, { entity: x.e, network: x.n, month: props.month })?.f.followersEnd ?? null : null,
})))

/* ----- cell state: typed strings per row key; untouched cells show the stored value ----- */
const raw = reactive({})                 // rowKey → { field → string }
const cellStr = (row, k) => raw[row.key]?.[k] ?? fmtIn(row.rec?.f[k])
const cellBad = (row, k) => {
  const s = raw[row.key]?.[k]; if (s == null || s.trim() === '') return false
  const v = evalExpr(s); return !isNum(v) || !!validateValue(k, v)
}
/** Field map of a row: stored values overridden by valid typed values. */
function rowF(row, type = props.type) {
  const f = { ...(row.rec?.f ?? {}) }
  for (const [k, s] of Object.entries(raw[row.key] ?? {})) {
    const v = s.trim() === '' ? null : evalExpr(s)
    if (v === null || (isNum(v) && !validateValue(k, v))) f[k] = v
  }
  return fullFields(type, f)
}
/** Live KPI cells per row key. */
const calcRows = computed(() => Object.fromEntries(rows.value.map((row) => {
  const rec = { type: props.type, month: props.month, member: props.member, f: rowF(row) }
  return [row.key, calc.value.map((k) => {
    const v = kpiValue(k, [rec]), st = statusFor(k, v, null, props.ctx)
    return { k, txt: fmtU(v, KPI[k].unit), cls: st === 'bad' ? 'is-bad' : st === 'warn' ? 'is-warn' : '' }
  })]
})))
const isExtra = (row) => extras.value.some((x) => x.t === props.type && x.m === props.month && x.mem === props.member && x.e === row.e && x.n === row.n)

/* ----- saving (per row, debounced) ----- */
const timers = new Map()                  // rowKey → { t, slot, row }
const pending = ref(0)
function schedule(row) {
  if (!props.canWrite) return
  const cur = timers.get(row.key)
  clearTimeout(cur?.t)
  const entry = { row, slot: { type: props.type, month: props.month, member: props.member } }
  entry.t = setTimeout(() => flushRow(row.key), 600)
  timers.set(row.key, entry)
  pending.value = timers.size
}
function flushRow(key) {
  const entry = timers.get(key); if (!entry) return
  clearTimeout(entry.t); timers.delete(key); pending.value = timers.size
  const { row, slot } = entry
  const f = rowF(row, slot.type)
  const existing = data.findSlot({ ...slot, entity: row.e, network: row.n })
  const typed = Object.values(f).some(isNum)
  if (!existing && !typed) return
  if (!existing && slot.type === 'social' && !isNum(f.followersStart) && isNum(row.carry)) {
    f.followersStart = row.carry                               // carry-over on first save (gridRecordFor)
    if (raw[row.key]) raw[row.key].followersStart = fmtIn(row.carry)
  }
  data.upsertRecord({ ...slot, entity: row.e, network: row.n, f }, { merge: false, label: `Grille ${row.e} ${mLabel(slot.month)}` }).catch(() => {})
}
function flushAll() { for (const key of [...timers.keys()]) flushRow(key) }

watch(() => [props.type, props.month, props.member], () => {
  flushAll()
  for (const k of Object.keys(raw)) delete raw[k]
})
onBeforeUnmount(flushAll)

function setCell(row, k, s) {
  if (!raw[row.key]) raw[row.key] = {}
  raw[row.key][k] = s
  if (!cellBad(row, k)) schedule(row)
}
function onBlur(row, k) {
  const s = raw[row.key]?.[k]; if (!s) return
  const v = evalExpr(s)
  if (isNum(v) && isExpr(s)) raw[row.key][k] = fmtIn(v)
}

/* ----- keyboard & paste ----- */
const sheet = ref(null)
function cellAt(ri, ci) { return sheet.value?.querySelector(`input[data-ri="${ri}"][data-ci="${ci}"]`) }
function move(t, dr, dc) { const n = cellAt(+t.dataset.ri + dr, +t.dataset.ci + dc); if (n) { n.focus(); n.select() } }
function onKey(e) {
  const t = e.target
  const atStart = t.selectionStart === 0 && t.selectionEnd === 0, atEnd = t.selectionStart === t.value.length
  if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); move(t, 1, 0) }
  else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) { e.preventDefault(); move(t, -1, 0) }
  else if (e.key === 'ArrowRight' && atEnd) { e.preventDefault(); move(t, 0, 1) }
  else if (e.key === 'ArrowLeft' && atStart) { e.preventDefault(); move(t, 0, -1) }
}
const EMPTY = /^(n\/?a|-|—)$/i
function onPaste(e) {
  const t = e.target; if (t.tagName !== 'INPUT' || !t.dataset.ri) return
  const text = e.clipboardData?.getData('text') ?? ''
  if (!/[\t\n]/.test(text.trim())) return
  e.preventDefault()
  const lines = text.replace(/\r/g, '').split('\n'); if (lines.at(-1) === '') lines.pop()
  const r0 = +t.dataset.ri, c0 = +t.dataset.ci
  let n = 0
  lines.forEach((line, dr) => line.split('\t').forEach((cell, dc) => {
    const row = rows.value[r0 + dr], k = cols.value[c0 + dc]
    if (!row || !k) return
    const s = cell.trim()
    const v = s === '' || EMPTY.test(s) ? null : evalExpr(s)
    if (v !== null && (!isNum(v) || validateValue(k, v))) return
    setCell(row, k, fmtIn(v)); n++
  }))
  toasts.push({ tone: 'ok', title: `${n} cellule${n > 1 ? 's' : ''} collée${n > 1 ? 's' : ''} depuis le presse-papiers` })
}

/* ----- rows: add / delete ----- */
const adding = ref(false)
const addForm = reactive({ e: '', n: '' })
function openAdd() { addForm.e = addForm.e || data.entities[0] || ''; addForm.n = addForm.n || data.networks[0] || ''; adding.value = !adding.value }
async function addRow() {
  if (!addForm.e) return
  const n = social.value ? addForm.n : undefined
  if (!rows.value.some((r) => r.e === addForm.e && r.n === n)) extras.value = [...extras.value, { t: props.type, m: props.month, mem: props.member, e: addForm.e, n }]
  adding.value = false
  await nextTick()
  const ri = rows.value.findIndex((r) => r.e === addForm.e && r.n === n)
  cellAt(ri, 0)?.focus()
}
async function delRow(row) {
  if (row.rec) {
    timers.delete(row.key); delete raw[row.key]
    await data.deleteRecords([row.rec.id])
    toasts.push({ tone: 'info', title: 'Fiche supprimée', body: `${row.e}${row.n ? ' · ' + row.n : ''} · ${mLabel(props.month)}`, action: { label: 'Annuler', run: () => data.undo() } })
  }
  extras.value = extras.value.filter((x) => !(x.t === props.type && x.m === props.month && x.mem === props.member && x.e === row.e && x.n === row.n))
}
</script>

<template>
  <section class="card qg">
    <header class="card__head qg__head">
      <div>
        <h3 class="card__title">Grille rapide · {{ mLabel(month) }} · {{ member }}</h3>
        <p class="card__sub">
          Une ligne par {{ social ? 'compte (entité × réseau)' : 'entité' }}. Flèches pour naviguer, collez directement un bloc copié depuis Excel,
          les colonnes KPI se recalculent en direct.
        </p>
      </div>
      <div class="card__actions qg__acts">
        <span v-if="pending" class="row dim qg__saving"><span class="spinner" /> Enregistrement…</span>
        <div class="seg" v-glide role="radiogroup" aria-label="Colonnes">
          <button type="button" role="radio" :aria-checked="colMode !== 'all'" :class="{ 'is-on': colMode !== 'all' }" @click="colMode = 'core'">Colonnes essentielles</button>
          <button type="button" role="radio" :aria-checked="colMode === 'all'" :class="{ 'is-on': colMode === 'all' }" @click="colMode = 'all'">Toutes ({{ FIELDS_OF[type].length }})</button>
        </div>
        <div class="qg__addw">
          <button type="button" class="btn btn--sm" :aria-expanded="adding" :disabled="!canWrite" @click="openAdd"><Icon name="plus" :size="14" /> Ajouter une ligne</button>
          <div v-if="adding" class="pop qg__pop" role="dialog" aria-label="Ajouter une ligne" @keydown.esc="adding = false">
            <label class="field"><span class="field__label">Entité</span>
              <select v-model="addForm.e" class="select"><option v-for="e in data.entities" :key="e" :value="e">{{ e }}</option></select></label>
            <label v-if="social" class="field"><span class="field__label">Réseau</span>
              <select v-model="addForm.n" class="select"><option v-for="n in data.networks" :key="n" :value="n">{{ n }}</option></select></label>
            <div class="row" style="justify-content: flex-end">
              <button type="button" class="btn btn--sm btn--ghost" @click="adding = false">Annuler</button>
              <button type="button" class="btn btn--sm btn--primary" @click="addRow">Ajouter</button>
            </div>
          </div>
        </div>
      </div>
    </header>

    <div v-if="rows.length" class="qg__wrap">
      <table ref="sheet" class="qg__t" @paste="onPaste">
        <thead>
          <tr>
            <th class="qg__sc qg__l">Entité</th>
            <th v-if="social" class="qg__sc2 qg__l">Réseau</th>
            <th v-for="k in cols" :key="k" :title="FIELD[k].hint || FIELD[k].label">{{ FIELD[k].label }}<span v-if="FIELD[k].unit" class="qg__u num"> {{ FIELD[k].unit }}</span></th>
            <th v-for="k in calc" :key="k" class="qg__calc" :title="KPI[k].formula.replace(/[{}]/g, '')">{{ KPI[k].label }}</th>
            <th class="qg__act"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, ri) in rows" :key="row.key" :class="{ 'is-new': !row.rec }">
            <td class="qg__sc">
              <button type="button" class="qg__open" title="Ouvrir dans le formulaire guidé" @click="emit('open', row.e, row.n)">{{ row.e }}</button>
            </td>
            <td v-if="social" class="qg__sc2">{{ row.n }}</td>
            <td v-for="(k, ci) in cols" :key="k" :class="{ 'is-bad': cellBad(row, k) }">
              <input :data-ri="ri" :data-ci="ci" :value="cellStr(row, k)" inputmode="decimal" autocomplete="off" spellcheck="false"
                     :aria-label="`${row.e}${row.n ? ' · ' + row.n : ''} — ${FIELD[k].label}`" :disabled="!canWrite"
                     :placeholder="k === 'followersStart' && !row.rec && isNum(row.carry) ? '↺ ' + fmtIn(row.carry) : ''"
                     @input="setCell(row, k, $event.target.value)" @keydown="onKey" @blur="onBlur(row, k)" />
            </td>
            <td v-for="c in calcRows[row.key]" :key="c.k" class="qg__calc num" :class="c.cls">{{ c.txt }}</td>
            <td class="qg__act">
              <button type="button" class="btn btn--ghost btn--icon btn--sm" :disabled="!canWrite || (!row.rec && !isExtra(row))"
                      :aria-label="row.rec ? 'Supprimer la fiche' : 'Retirer la ligne'" :title="row.rec ? 'Supprimer la fiche' : 'Retirer la ligne'" @click="delRow(row)">
                <Icon name="trash" :size="14" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <EmptyState v-else icon="grid" title="Aucune ligne pour ce mois" :text="`Ajoutez une ligne par ${social ? 'compte' : 'entité'} à renseigner.`">
      <button type="button" class="btn btn--primary" :disabled="!canWrite" @click="openAdd"><Icon name="plus" :size="14" /> Ajouter une ligne</button>
    </EmptyState>
  </section>
</template>

<style scoped>
.qg__head { flex-wrap: wrap; margin-bottom: var(--sp-3); }
.qg__head > div:first-child { flex: 1 1 320px; min-width: 0; }
.qg__acts { flex-wrap: wrap; gap: var(--sp-2); }
.qg__saving { font-size: var(--t-xs); }
.qg__addw { position: relative; }
.qg__pop { top: calc(100% + 6px); right: 0; width: 260px; padding: var(--sp-3); display: flex; flex-direction: column; gap: var(--sp-3); }

.qg__wrap { overflow: auto; border: 1px solid var(--line); border-radius: var(--r-md); max-height: calc(100vh - 300px); }
.qg__t { border-collapse: separate; border-spacing: 0; font-size: var(--t-label); min-width: 100%; width: auto; }
.qg__t th {
  position: sticky; top: 0; z-index: 2; background: var(--surface-2);
  padding: 8px 10px; border-bottom: 1px solid var(--line); border-right: 1px solid var(--line);
  min-width: 104px; max-width: 140px; color: var(--text-2); font-weight: var(--w); font-size: var(--t-xs);
  white-space: normal; line-height: 1.25; vertical-align: bottom; text-align: right;
}
.qg__t th.qg__l { text-align: left; }
.qg__u { color: var(--text-4); }
.qg__t th.qg__calc { color: var(--accent-ink); background: var(--accent-soft); }
.qg__t td { border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); padding: 0; height: 36px; background: var(--surface); }
.qg__t tbody tr:hover td { background: var(--surface-2); }
.qg__t tbody tr:last-child td { border-bottom: 0; }
.qg__t td input {
  width: 100%; height: 35px; border: 0; padding: 0 10px; background: transparent; outline: none;
  font-family: var(--mono); font-weight: var(--w-light); font-size: var(--t-label); text-align: right; color: var(--text);
}
.qg__t td input:focus { background: var(--accent-soft); outline: 1.5px solid var(--accent); outline-offset: -1.5px; border-radius: 0; }
.qg__t td input::placeholder { color: var(--text-4); }
.qg__t td.is-bad input { color: var(--bad); background: var(--bad-soft); }

.qg__t .qg__sc { position: sticky; left: 0; z-index: 1; min-width: 150px; max-width: 150px; padding: 0 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qg__t .qg__sc2 { position: sticky; left: 150px; z-index: 1; min-width: 110px; padding: 0 12px; white-space: nowrap; color: var(--text-2); }
.qg__t th.qg__sc, .qg__t th.qg__sc2 { z-index: 3; text-align: left; }
.qg__open { color: var(--text); text-align: left; }
.qg__open:hover { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line-3); }
tr.is-new .qg__open { color: var(--text-3); }
.qg__t td.qg__calc { background: color-mix(in oklab, var(--accent-soft) 55%, white); text-align: right; padding: 0 10px; white-space: nowrap; color: var(--accent-ink); font-size: var(--t-label); }
.qg__t td.qg__calc.is-bad { color: var(--bad); }
.qg__t td.qg__calc.is-warn { color: var(--warn); }
.qg__t .qg__act { min-width: 44px; max-width: 44px; padding: 0 4px; text-align: center; }
</style>
