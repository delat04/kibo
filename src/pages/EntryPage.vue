<script setup>
// Data entry ("Saisie"), modelled on the original app's guided entry screen:
// header (type · mode · member · keyboard legend · year bar + month strip), then either
//   - the guided form: progress matrix, form with groups, live KPI side panel, or
//   - the quick grid: one row per account for the month.
// The page owns the slot and the draft of the guided form; saving is debounced (merge:false).
// Route query (type, month, entity, network, member, prefill JSON) opens a sheet, pre-filled by the AI agent.
import { ref, reactive, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import EntryHeader from '@/components/entry/EntryHeader.vue'
import ProgressMatrix from '@/components/entry/ProgressMatrix.vue'
import GuidedForm from '@/components/entry/GuidedForm.vue'
import KpiSidePanel from '@/components/entry/KpiSidePanel.vue'
import QuickGrid from '@/components/entry/QuickGrid.vue'
import { slotNet, monthStats, matrixModel, nextTarget, readPref, writePref } from '@/components/entry/entryModel.js'
import { useData } from '@/stores/data.js'
import { useUI } from '@/stores/ui.js'
import { useAuth } from '@/stores/auth.js'
import { useToasts } from '@/stores/toasts.js'
import { GROUPS, FIELD, FIELDS_OF, validateValue, validateRecordFields, completeness, fullFields, nextMonthCopy, mLabel, mAdd, mNow, isMonthKey } from '@/domain/fields.js'
import { previousSocial } from '@/domain/aggregate.js'
import { parseDeliverables } from '@/domain/excel.js'
import { evalExpr, isExpr, fmtIn, isNum, sum } from '@/domain/utils.js'

const data = useData(), ui = useUI(), auth = useAuth(), toasts = useToasts()
const route = useRoute(), router = useRouter()
const canWrite = computed(() => auth.can('data.write'))

/* ---------- per-viewer preferences (mode, matrix scope, open groups, last type/member) ---------- */
const PREF = 'kibo.entry.prefs'
const prefs = reactive({ mode: 'form', allEnts: false, liveAll: false, groups: {}, type: 'social', member: '', ...readPref(PREF, {}) })
watch(prefs, (v) => writePref(PREF, v), { deep: true })

/* ---------- slot ---------- */
const memberBase = () => { const act = data.members.map((m) => m.name).filter(Boolean); return act.length ? act : [...data.memberList] }
function defaults(seed) {
  const type = seed.type === 'design' || seed.type === 'social' ? seed.type : prefs.type === 'design' ? 'design' : 'social'
  const mems = memberBase()
  const member = seed.member || (mems.includes(prefs.member) ? prefs.member : '') || mems.find((m) => data.records.some((r) => r.type === type && r.member === m)) || mems[0] || ''
  const month = isMonthKey(seed.month) ? seed.month : data.months.at(-1) || mNow()
  const entity = seed.entity || data.records.find((r) => r.type === type && r.member === member)?.entity || data.entities[0] || ''
  const network = seed.network || data.records.find((r) => r.type === 'social' && r.member === member && r.entity === entity)?.network || data.networks[0] || 'LinkedIn'
  return { type, month, member, entity, network }
}
const q0 = route.query
let pendingPrefill = parsePrefill(q0.prefill)
if (pendingPrefill) prefs.mode = 'form'
const slot = reactive(defaults({ type: q0.type, month: q0.month, entity: q0.entity, network: q0.network, member: q0.member }))
if (Object.keys(q0).length) router.replace({ name: 'entry' })           // one-shot: consumed

const members = computed(() => { const l = memberBase(); if (slot.member && !l.includes(slot.member)) l.push(slot.member); return l })
const entities = computed(() => (slot.entity && !data.entities.includes(slot.entity) ? [...data.entities, slot.entity] : data.entities))
const networks = computed(() => (slot.network && !data.networks.includes(slot.network) ? [...data.networks, slot.network] : data.networks))
const net = (s) => slotNet(s.type, s.network)
const record = computed(() => data.findSlot({ ...slot, network: net(slot) }) ?? null)
const prevMonth = computed(() => mAdd(slot.month, -1))
const prevRec = computed(() => data.findSlot({ ...slot, month: prevMonth.value, network: net(slot) }) ?? null)

/* ---------- header data ---------- */
const counts = computed(() => {
  const c = { social: 0, design: 0 }
  for (const r of data.records) if (r.month === slot.month && r.member === slot.member) c[r.type]++
  return c
})
const stats = computed(() => monthStats(data.records, slot.type, slot.member))
const pickerStatus = computed(() => Object.fromEntries(Object.entries(stats.value).map(([m, s]) => [m, s.st])))
const matrix = computed(() => matrixModel({
  records: data.records, type: slot.type, month: slot.month, member: slot.member, entity: slot.entity,
  entities: data.entities, networks: networks.value, allEnts: prefs.allEnts, findSlot: data.findSlot,
}))
const netStatus = computed(() => {
  const out = {}
  if (slot.type !== 'social') return out
  for (const n of networks.value) {
    const r = data.findSlot({ type: 'social', month: slot.month, member: slot.member, entity: slot.entity, network: n })
    if (r) out[n] = completeness(r) >= 1 ? 'full' : 'partial'
  }
  return out
})

/* ---------- draft of the guided form ---------- */
const draft = reactive({ raw: {}, errors: {}, carry: {}, notes: '', deliverables: '', prefilled: false })
const saveState = ref('')            // '' | 'saving' | 'saved' | 'invalid'
const formRef = ref(null)
let timer = null, pendingSlot = null, savingNow = 0

const values = computed(() => { const o = {}; for (const [k, s] of Object.entries(draft.raw)) o[k] = evalExpr(s); return o })
const numeric = () => Object.fromEntries(Object.entries(values.value).filter(([k, v]) => isNum(v) && !draft.errors[k] && FIELD[k]?.type === slot.type))
const draftRec = computed(() => ({ type: slot.type, month: slot.month, member: slot.member, entity: slot.entity, network: net(slot), f: fullFields(slot.type, numeric()) }))
const warnings = computed(() => validateRecordFields(slot.type, draftRec.value.f))
const comp = computed(() => completeness(draftRec.value))
const targetCtx = computed(() => ({ ...data.targetCtx, member: slot.member }))
const toRaw = (f, type) => Object.fromEntries(Object.entries(f).filter(([k, v]) => FIELD[k]?.type === type && isNum(v)).map(([k, v]) => [k, fmtIn(v)]))

function parsePrefill(s) {
  if (!s) return null
  try { const o = JSON.parse(s); return o && typeof o === 'object' ? o : null } catch { return null }
}
function syncSelection() { ui.selection = { kind: 'entry', ...slot, network: net(slot), record_id: record.value?.id ?? null } }

function loadSlot() {
  const r = record.value
  const f = r ? { ...r.f } : {}
  const carry = {}
  if (slot.type === 'social' && !isNum(f.followersStart)) {
    const p = previousSocial(data.records, { entity: slot.entity, network: slot.network, month: slot.month })
    if (p) { f.followersStart = p.f.followersEnd; carry.followersStart = p.month }
  }
  let prefilled = false, notes = r?.notes ?? '', deliverables = r?.deliverables ?? ''
  if (pendingPrefill) {
    for (const [k, v] of Object.entries(pendingPrefill)) {
      if (k === 'notes' && typeof v === 'string') { notes = v; prefilled = true; continue }
      if (k === 'deliverables' && typeof v === 'string' && slot.type === 'design') { deliverables = v; prefilled = true; continue }
      if (FIELD[k]?.type !== slot.type) continue
      const n = typeof v === 'string' ? evalExpr(v) : v
      if (isNum(n) && !validateValue(k, n)) { f[k] = n; delete carry[k]; prefilled = true }
    }
    pendingPrefill = null
  }
  draft.raw = toRaw(f, slot.type)
  draft.errors = {}; draft.carry = carry
  draft.notes = notes; draft.deliverables = deliverables; draft.prefilled = prefilled
  saveState.value = ''
  syncSelection()
}

/** Saves the pending draft for the slot it was typed in. Synchronous payload, async write. */
function flush({ leaving = false } = {}) {
  clearTimeout(timer); timer = null
  const s = pendingSlot; pendingSlot = null
  if (!s) return
  if (Object.values(draft.errors).some(Boolean)) {
    saveState.value = 'invalid'
    if (leaving) toasts.push({ tone: 'bad', title: 'Fiche non enregistrée', body: `${s.entity} · ${mLabel(s.month)} : corrigez les valeurs invalides.` })
    return
  }
  if (!s.entity || !s.member) { saveState.value = ''; return }
  const f = fullFields(s.type, Object.fromEntries(Object.entries(draft.raw).map(([k, x]) => [k, evalExpr(x)]).filter(([, v]) => isNum(v))))
  const existing = data.findSlot({ ...s, network: net(s) })
  // a carried-over value alone (last month's followers) must not create a sheet
  const any = Object.entries(f).some(([k, v]) => isNum(v) && !draft.carry[k]) || draft.notes.trim() || (s.type === 'design' && draft.deliverables.trim())
  if (!existing && !any) { saveState.value = ''; return }
  const payload = { type: s.type, month: s.month, member: s.member, entity: s.entity, network: net(s), f, notes: draft.notes }
  if (s.type === 'design') payload.deliverables = draft.deliverables
  draft.prefilled = false
  savingNow++
  const same = () => s.type === slot.type && s.month === slot.month && s.member === slot.member && s.entity === slot.entity && net(s) === net(slot)
  data.upsertRecord(payload, { merge: false, label: `Saisie ${s.entity} ${mLabel(s.month)}` })
    .then(() => { if (same()) { saveState.value = timer ? 'saving' : 'saved'; syncSelection() } })
    .catch(() => { if (same()) saveState.value = '' })
    .finally(() => { savingNow-- })
}
function schedule(delay = 700) {
  if (!canWrite.value) return
  if (!pendingSlot) pendingSlot = { ...slot }
  clearTimeout(timer); saveState.value = 'saving'
  timer = setTimeout(() => flush(), delay)
}

watch(() => ({ ...slot }), (n, o) => {
  if (o) flush({ leaving: true })
  loadSlot()
  prefs.type = n.type; prefs.member = n.member
}, { immediate: true })

// Data arriving after mount (first load): fill the parts of the slot that were still empty.
watch(() => [memberBase().length, data.entities.length], () => {
  if (slot.member && slot.entity) return
  const d = defaults({ type: slot.type, month: slot.month, member: slot.member, entity: slot.entity, network: slot.network })
  Object.assign(slot, { member: d.member, entity: d.entity, network: d.network })
})
// Leaving the guided form for the grid: save what was typed right away.
watch(() => prefs.mode, () => flush({ leaving: true }))

// Undo, deletion or a remote change of the open sheet: reload it unless the user is typing.
function matchesDraft(r) {
  const mine = fullFields(slot.type, numeric())
  if (!r) return !Object.entries(mine).some(([k, v]) => isNum(v) && !draft.carry[k]) && !draft.notes
  const theirs = fullFields(slot.type, r.f)
  return FIELDS_OF[slot.type].every((k) => fmtIn(theirs[k]) === fmtIn(mine[k])) && (r.notes ?? '') === draft.notes
}
watch(record, (r) => {
  if (timer || savingNow || draft.prefilled) return
  if (!matchesDraft(r)) loadSlot(); else syncSelection()
})

// The agent can re-open the page with a new query while it is already displayed.
watch(() => route.query, (q) => {
  if (!q || !Object.keys(q).length) return
  const want = { ...slot }
  if (q.type === 'social' || q.type === 'design') want.type = q.type
  if (isMonthKey(q.month)) want.month = q.month
  for (const k of ['entity', 'network', 'member']) if (q[k]) want[k] = String(q[k])
  pendingPrefill = parsePrefill(q.prefill)
  if (pendingPrefill) prefs.mode = 'form'
  const same = Object.keys(want).every((k) => want[k] === slot[k])
  Object.assign(slot, want)
  if (same && pendingPrefill) { flush(); loadSlot() }
  router.replace({ name: 'entry' })
})

onBeforeUnmount(() => {
  flush({ leaving: true })
  if (ui.selection?.kind === 'entry') ui.selection = null
})

/* ---------- form intents ---------- */
function onInput(k, s) {
  draft.raw[k] = s
  const v = evalExpr(s)
  draft.errors[k] = Number.isNaN(v) ? 'Nombre ou calcul non valide' : v == null ? null : validateValue(k, v)
  if (draft.carry[k]) delete draft.carry[k]
  schedule()
}
function onBlur(k) {
  const s = draft.raw[k]; if (!s) return
  const v = evalExpr(s)
  if (isNum(v) && isExpr(s)) draft.raw[k] = fmtIn(v)
}
function onNotes(s) { draft.notes = s; schedule() }
function onDeliverables(s) { draft.deliverables = s; schedule() }
function useRef(k) { const v = prevRec.value?.f?.[k]; if (isNum(v)) onInput(k, fmtIn(v)) }
function toggleGroup(g, open) { prefs.groups = { ...prefs.groups, [slot.type + ':' + g.id]: open } }

function copyPrevious() {
  const p = prevRec.value; if (!p) return
  const c = nextMonthCopy(p)          // social: start ← last month's end, end emptied
  const keep = slot.type === 'social' && !isNum(c.f.followersStart) && draft.carry.followersStart
    ? { s: draft.raw.followersStart, m: draft.carry.followersStart } : null
  draft.raw = toRaw(c.f, slot.type)
  draft.errors = {}; draft.carry = {}
  if (keep) { draft.raw.followersStart = keep.s; draft.carry.followersStart = keep.m }
  if (slot.type === 'design') draft.deliverables = p.deliverables || ''
  schedule(0)
  toasts.push({ tone: 'info', title: `Valeurs de ${mLabel(p.month)} reprises`, body: 'Ajustez ce qui a changé.', action: { label: 'Annuler', run: () => data.undo() } })
}
function clearForm() {
  const had = !!record.value
  draft.raw = {}; draft.errors = {}; draft.carry = {}
  if (had) {
    schedule(0)
    toasts.push({ tone: 'info', title: 'Fiche vidée', action: { label: 'Annuler', run: () => data.undo() } })
  }
}
async function deleteRecord() {
  const r = record.value; if (!r) return
  clearTimeout(timer); timer = null; pendingSlot = null
  await data.deleteRecords([r.id])
  toasts.push({ tone: 'info', title: 'Fiche supprimée', body: `${slot.entity}${slot.type === 'social' ? ' · ' + slot.network : ''} · ${mLabel(slot.month)}`, action: { label: 'Annuler', run: () => data.undo() } })
}
function parseDeliv() {
  const T = parseDeliverables(draft.deliverables || '')
  if (!T) { toasts.push({ tone: 'bad', title: 'Décrivez d’abord les livrables' }); return }
  for (const [k, v] of Object.entries(T)) { draft.raw[k] = fmtIn(v); draft.errors[k] = null }
  if (!isNum(values.value.visualsTotal)) draft.raw.visualsTotal = fmtIn(sum(Object.values(T)))
  schedule(0)
  toasts.push({ tone: 'ok', title: 'Types détectés', body: Object.entries(T).filter(([, v]) => v).map(([k, v]) => `${v} ${FIELD[k].label.toLowerCase()}`).join(', ') })
}
function acceptPrefill() { draft.prefilled = false; schedule(0) }
function discardPrefill() { draft.prefilled = false; loadSlot() }

/* ---------- navigation between sheets ---------- */
async function gotoRecord(e, n, focus = true) {
  slot.entity = e
  if (n && slot.type === 'social') slot.network = n
  if (prefs.mode !== 'form') prefs.mode = 'form'
  if (!focus) return
  await nextTick()
  formRef.value?.focusFirst()
}
function nextRecord() {
  const t = nextTarget(matrix.value, slot.entity, slot.network, slot.type)
  if (!t) { toasts.push({ tone: 'ok', title: 'Toutes les fiches sont complètes' }); return }
  gotoRecord(t.e, t.n)
  toasts.push({ tone: 'info', title: `Fiche ${t.e}${slot.type === 'social' ? ' · ' + t.n : ''}`, timeout: 1800 })
}

function askAgent() {
  const s = { ...slot, network: net(slot) }
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', { detail: {
    kind: 'entry',
    id: `${s.type}:${s.month}:${s.entity}:${s.network ?? ''}:${s.member}`,
    title: `Fiche ${s.entity}${s.network ? ' · ' + s.network : ''} · ${mLabel(s.month)}`,
    data: { slot: s, record_id: record.value?.id ?? null, values: draftRec.value.f, notes: draft.notes, deliverables: s.type === 'design' ? draft.deliverables : undefined, warnings: warnings.value, completeness: Math.round(comp.value * 100) },
  } }))
}
</script>

<template>
  <div class="ep">
    <EmptyState v-if="!members.length" icon="users" title="Ajoutez d’abord un membre de l’équipe"
                text="Chaque fiche de saisie est rattachée à la personne qui la remplit.">
      <router-link class="btn btn--primary" :to="{ name: 'settings' }"><Icon name="plus" :size="14" /> Ajouter un membre</router-link>
    </EmptyState>

    <template v-else>
      <EntryHeader
        v-model:type="slot.type" v-model:mode="prefs.mode" v-model:member="slot.member" v-model:month="slot.month"
        :members="members" :counts="counts" :stats="stats" :picker-status="pickerStatus" />

      <EmptyState v-if="!entities.length" icon="entity" title="Aucune entité"
                  text="Ajoutez les entités (marques, filiales) dans les réglages pour commencer la saisie.">
        <router-link class="btn btn--primary" :to="{ name: 'settings' }"><Icon name="plus" :size="14" /> Ajouter une entité</router-link>
      </EmptyState>

      <div v-else-if="prefs.mode === 'form'" class="ep__layout">
        <div class="ep__main">
          <ProgressMatrix :model="matrix" :type="slot.type" :month="slot.month" :member="slot.member"
                          :entity="slot.entity" :network="slot.network" :all-ents="prefs.allEnts"
                          @select="(e, n) => gotoRecord(e, n)" @toggle-ents="prefs.allEnts = !prefs.allEnts" />
          <GuidedForm ref="formRef"
                      :type="slot.type" :groups="GROUPS[slot.type]" :draft="draft" :values="values" :open-state="prefs.groups"
                      :entity="slot.entity" :entities="entities" :network="slot.network" :networks="networks" :net-status="netStatus"
                      :prev-rec="prevRec" :prev-month="prevMonth" :has-record="!!record" :can-write="canWrite"
                      @input="onInput" @blur="onBlur" @notes="onNotes" @deliverables="onDeliverables" @toggle="toggleGroup"
                      @entity="(e) => gotoRecord(e, null, false)" @network="(n) => (slot.network = n)"
                      @copy-prev="copyPrevious" @clear="clearForm" @delete="deleteRecord" @parse-deliv="parseDeliv"
                      @next="nextRecord" @use-ref="useRef" @accept-prefill="acceptPrefill" @discard-prefill="discardPrefill" />
        </div>
        <aside class="ep__side">
          <KpiSidePanel :type="slot.type" :draft-rec="draftRec" :prev-rec="prevRec" :ctx="targetCtx" :completeness="comp"
                        :warnings="warnings" :save-state="saveState" :can-write="canWrite" :show-all="prefs.liveAll"
                        @next="nextRecord" @ask="askAgent" @toggle-all="prefs.liveAll = !prefs.liveAll" />
        </aside>
      </div>

      <QuickGrid v-else :type="slot.type" :month="slot.month" :member="slot.member" :ctx="targetCtx" :can-write="canWrite"
                 @open="(e, n) => gotoRecord(e, n)" />
    </template>
  </div>
</template>

<style scoped>
.ep { display: flex; flex-direction: column; gap: var(--sp-4); }
.ep__layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--sp-4); align-items: start; }
.ep__main { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
.ep__side { position: sticky; top: calc(var(--tb-h, 100px) + var(--sp-3)); min-width: 0; }

@container main (max-width: 1180px) {
  .ep__layout { grid-template-columns: minmax(0, 1fr) 320px; }
}
@container main (max-width: 900px) {
  .ep__layout { grid-template-columns: minmax(0, 1fr); }
  .ep__side { position: static; }
}
</style>
