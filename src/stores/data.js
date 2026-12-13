// Single source of truth for platform data (records, team, entities, targets, settings).
// Writes are optimistic, go through `repo`, and push an undo entry.
import { defineStore } from 'pinia'
import { ref, computed, shallowRef } from 'vue'
import { repo } from '@/lib/repo.js'
import { seedState, migrate } from '@/domain/seed.js'
import { createRecord, recKey, normalizeRecord, fullFields } from '@/domain/fields.js'
import { allMonths, entityList, memberNames, networkList, createDeriveCache } from '@/domain/aggregate.js'
import { defaultTargets } from '@/domain/kpis.js'
import { useToasts } from './toasts.js'

export const useData = defineStore('data', () => {
  const records = shallowRef([])
  const members = ref([])
  const entitiesRaw = ref([])
  const networksRaw = ref([])
  const targets = ref(defaultTargets())
  const memberTargets = ref({})
  const settings = ref({ company: 'KIBO' })
  const status = ref('idle')          // idle | loading | ready | error
  const error = ref(null)
  const savedAt = ref(null)
  const saving = ref(0)
  const undoStack = ref([])           // [{label, undo: async fn}]
  const derive = shallowRef(createDeriveCache())

  const social = computed(() => records.value.filter((r) => r.type === 'social'))
  const design = computed(() => records.value.filter((r) => r.type === 'design'))
  const months = computed(() => allMonths(records.value))
  const entities = computed(() => entityList(entitiesRaw.value, records.value))
  const networks = computed(() => networkList(networksRaw.value, records.value))
  const memberList = computed(() => memberNames(members.value, records.value))
  /** Context object expected by the domain target/status helpers. */
  const targetCtx = computed(() => ({ targets: targets.value, memberTargets: memberTargets.value, members: members.value }))
  const byKey = computed(() => new Map(records.value.map((r) => [recKey(r), r])))

  function setRecords(list) {
    records.value = list.map((r) => normalizeRecord(r))
    derive.value = createDeriveCache()
  }

  async function load() {
    status.value = 'loading'
    try {
      const d = await repo.loadAll(() => {
        const s = seedState()
        return { records: [], members: s.members, entities: s.entities, networks: s.networks, targets: s.targets, memberTargets: s.memberTargets, settings: s.settings }
      })
      setRecords(d.records)
      members.value = d.members
      entitiesRaw.value = d.entities
      networksRaw.value = d.networks
      targets.value = { ...defaultTargets(), ...d.targets }
      memberTargets.value = d.memberTargets ?? {}
      settings.value = { company: 'KIBO', ...d.settings }
      status.value = 'ready'
    } catch (e) {
      error.value = e; status.value = 'error'
      useToasts().push({ tone: 'bad', title: 'Chargement impossible', body: e.message })
    }
  }

  async function write(label, fn, undo) {
    saving.value++
    try {
      const out = await fn()
      savedAt.value = new Date()
      if (undo) { undoStack.value.unshift({ label, undo, at: Date.now() }); undoStack.value.length = Math.min(undoStack.value.length, 50) }
      return out
    } catch (e) {
      useToasts().push({ tone: 'bad', title: 'Enregistrement impossible', body: e.message })
      await load()                     // resync after a failed optimistic write
      throw e
    } finally { saving.value-- }
  }

  function findSlot({ type, month, member, entity, network }) {
    return byKey.value.get(recKey({ type, month, member, entity, network }))
  }

  /** Create or update one record (merges fields when `merge`). */
  async function upsertRecord(input, { merge = true, label } = {}) {
    const prev = input.id ? records.value.find((r) => r.id === input.id) : findSlot(input)
    const next = prev
      ? normalizeRecord({ ...prev, ...input, id: prev.id, f: merge ? { ...prev.f, ...(input.f ?? {}) } : fullFields(prev.type, input.f) })
      : createRecord(input)
    setRecords(prev ? records.value.map((r) => (r.id === prev.id ? next : r)) : [...records.value, next])
    const saved = await write(label ?? (prev ? 'Modification de fiche' : 'Nouvelle fiche'),
      () => repo.upsertRecord(prev ? next : { ...next, id: repo.kind === 'cloud' ? undefined : next.id }),
      prev ? () => upsertRecord(prev, { merge: false, label: 'Annulation' }) : null)
    if (saved && saved.id !== next.id) setRecords(records.value.map((r) => (r === next ? { ...next, id: saved.id } : r)))
    if (!prev && saved) undoStack.value[0] = { label: 'Nouvelle fiche', undo: () => deleteRecords([saved.id], { silent: true }), at: Date.now() }
    return saved
  }

  async function upsertRecords(list, label = 'Import') {
    const out = await write(label, () => repo.upsertRecords(list))
    await load()
    return out
  }

  async function deleteRecords(ids, { silent = false } = {}) {
    const gone = records.value.filter((r) => ids.includes(r.id))
    setRecords(records.value.filter((r) => !ids.includes(r.id)))
    await write(`Suppression de ${ids.length} fiche(s)`, () => repo.deleteRecords(ids),
      silent ? null : () => upsertRecords(gone.map((r) => ({ ...r, id: repo.kind === 'cloud' ? undefined : r.id })), 'Restauration'))
  }

  async function setTarget(key, t) {
    const before = targets.value[key]
    targets.value = { ...targets.value, [key]: t }
    await write('Cible modifiée', () => repo.setTarget(key, t), () => setTarget(key, before))
  }
  async function setMemberTarget(memberId, key, t) {
    const before = memberTargets.value[memberId]?.[key] ?? null
    const mt = { ...memberTargets.value, [memberId]: { ...(memberTargets.value[memberId] ?? {}) } }
    if (t) mt[memberId][key] = t; else delete mt[memberId][key]
    memberTargets.value = mt
    await write('Cible individuelle modifiée', () => repo.setMemberTarget(memberId, key, t), () => setMemberTarget(memberId, key, before))
  }
  async function upsertMember(m) {
    const i = members.value.findIndex((x) => x.id === m.id)
    members.value = i >= 0 ? members.value.map((x) => (x.id === m.id ? m : x)) : [...members.value, m]
    await write('Équipe modifiée', () => repo.upsertMember(m))
  }
  async function removeMember(id) {
    members.value = members.value.filter((m) => m.id !== id)
    await write('Membre retiré', () => repo.removeMember(id))
  }
  async function upsertEntity(name, active = true) {
    entitiesRaw.value = active ? [...new Set([...entitiesRaw.value, name])] : entitiesRaw.value.filter((e) => e !== name)
    await write('Entités modifiées', () => repo.upsertEntity(name, active))
  }
  async function setSetting(key, value) {
    settings.value = { ...settings.value, [key]: value }
    await write('Réglage modifié', () => repo.setSetting(key, value))
  }

  async function undo() {
    const e = undoStack.value.shift()
    if (!e) return false
    await e.undo()
    undoStack.value.shift()             // the undo itself pushed an entry — drop it
    useToasts().push({ tone: 'info', title: 'Annulé', body: e.label })
    return true
  }

  /** Replace everything from a legacy JSON backup (local mode only; cloud uses import_legacy_state). */
  async function importLegacy(json) {
    const st = migrate(json)
    const list = [...st.social, ...st.design]
    if (repo.kind === 'local') {
      await repo.replaceAll({ records: list, members: st.members, entities: st.entities, networks: st.networks, targets: st.targets, memberTargets: st.memberTargets, settings: st.settings })
      await load()
    } else {
      await upsertRecords(list.map((r) => ({ ...r, id: undefined })), 'Import JSON')
    }
    return list.length
  }

  let unsub = null
  function live() {
    unsub?.()
    let t = null
    unsub = repo.subscribe(() => { clearTimeout(t); t = setTimeout(() => { if (!saving.value) load() }, 400) })
  }

  return {
    records, members, entitiesRaw, networksRaw, targets, memberTargets, settings, status, error, savedAt, saving, undoStack, derive,
    social, design, months, entities, networks, memberList, targetCtx,
    load, live, findSlot, upsertRecord, upsertRecords, deleteRecords, setTarget, setMemberTarget,
    upsertMember, removeMember, upsertEntity, setSetting, undo, importLegacy,
  }
})
