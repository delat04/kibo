// Data access. Two implementations behind one interface:
//   CloudRepo  → Supabase tables (RLS, realtime, audit log/undo on the server)
//   LocalRepo  → this browser only (demo mode before keys are configured)
// Stores never talk to Supabase directly; they go through `repo`.
import { supabase } from './supabase.js'

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))

// DB row ⇄ domain record
const fromRow = (r) => ({
  id: r.id, type: r.type, month: r.month, entity: r.entity, network: r.network ?? undefined,
  member: r.member ?? '', f: r.f ?? {}, notes: r.notes ?? '', deliverables: r.deliverables ?? '',
  source: r.source, updatedAt: r.updated_at, updatedBy: r.updated_by,
})
const toRow = (r) => ({
  ...(r.id ? { id: r.id } : {}),
  type: r.type, month: r.month, entity: r.entity, network: r.type === 'social' ? (r.network || null) : null,
  member: r.member || null, f: r.f ?? {}, notes: r.notes ?? '', deliverables: r.deliverables ?? '',
  source: r.source ?? 'manual',
})

class CloudRepo {
  kind = 'cloud'
  async loadAll() {
    const q = (t, sel = '*') => supabase.from(t).select(sel)
    const [rec, mem, ent, net, tg, mt, st] = await Promise.all([
      q('records').is('deleted_at', null).order('month'),
      q('members').order('sort'), q('entities').order('sort'), q('networks').order('sort'),
      q('targets'), q('member_targets'), q('settings'),
    ])
    for (const r of [rec, mem, ent, net, tg, mt, st]) if (r.error) throw r.error
    const targets = Object.fromEntries(tg.data.map((t) => [t.kpi_key, { op: t.op, a: num(t.a), b: num(t.b) }]))
    const memberTargets = {}
    for (const t of mt.data) (memberTargets[t.member_id] ??= {})[t.kpi_key] = { op: t.op, a: num(t.a), b: num(t.b) }
    return {
      records: rec.data.map(fromRow),
      members: mem.data.map((m) => ({ id: m.id, name: m.name, role: m.role_label, active: m.active })),
      entities: ent.data.filter((e) => e.active).map((e) => e.id),
      networks: net.data.filter((n) => n.active).map((n) => n.id),
      targets, memberTargets,
      settings: Object.fromEntries(st.data.map((s) => [s.key, s.value])),
    }
  }
  async upsertRecord(r) {
    const row = toRow(r)
    const { data, error } = row.id
      ? await supabase.from('records').update(row).eq('id', row.id).select().single()
      : await supabase.from('records').insert(row).select().single()
    if (error) throw error
    return fromRow(data)
  }
  async upsertRecords(list) {
    const { data, error } = await supabase.from('records').upsert(list.map(toRow)).select()
    if (error) throw error
    return data.map(fromRow)
  }
  async deleteRecords(ids) {
    const { error } = await supabase.from('records').update({ deleted_at: new Date().toISOString() }).in('id', ids)
    if (error) throw error
  }
  async setTarget(key, t) {
    const { error } = await supabase.from('targets').upsert({ kpi_key: key, op: t.op, a: t.a ?? null, b: t.b ?? null })
    if (error) throw error
  }
  async setMemberTarget(member, key, t) {
    const q = t
      ? supabase.from('member_targets').upsert({ member_id: member, kpi_key: key, op: t.op, a: t.a ?? null, b: t.b ?? null })
      : supabase.from('member_targets').delete().eq('member_id', member).eq('kpi_key', key)
    const { error } = await q
    if (error) throw error
  }
  async upsertMember(m) {
    const { error } = await supabase.from('members').upsert({ id: m.id, name: m.name, role_label: m.role ?? '', active: m.active !== false })
    if (error) throw error
  }
  async removeMember(id) { const { error } = await supabase.from('members').update({ active: false }).eq('id', id); if (error) throw error }
  async upsertEntity(name, active = true) { const { error } = await supabase.from('entities').upsert({ id: name, name, active }); if (error) throw error }
  async setSetting(key, value) { const { error } = await supabase.from('settings').upsert({ key, value }); if (error) throw error }
  async recentChanges(limit = 30) {
    const { data, error } = await supabase.from('change_log').select('*').order('id', { ascending: false }).limit(limit)
    if (error) throw error
    return data
  }
  async undoChange(id) { const { error } = await supabase.rpc('undo_change', { p_change: id }); if (error) throw error }
  subscribe(onChange) {
    const ch = supabase.channel('kibo-data')
    for (const t of ['records', 'members', 'entities', 'targets', 'member_targets', 'settings']) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, (p) => onChange(t, p))
    }
    ch.subscribe()
    return () => supabase.removeChannel(ch)
  }
}

// ── Local (browser) implementation ─────────────────────────────────
const LS = 'kibo-kpi-studio:v3'
class LocalRepo {
  kind = 'local'
  #s = null
  #log = []
  #load() {
    if (this.#s) return this.#s
    try { this.#s = JSON.parse(localStorage.getItem(LS) || 'null') } catch { this.#s = null }
    return this.#s
  }
  #save() { try { localStorage.setItem(LS, JSON.stringify(this.#s)) } catch { /* quota / private mode */ } }
  #track(table, before, after) {
    this.#log.unshift({ id: this.#log.length + 1, at: new Date().toISOString(), table_name: table, before, after, op: before ? (after ? 'UPDATE' : 'DELETE') : 'INSERT' })
    this.#log.length = Math.min(this.#log.length, 200)
  }
  async loadAll(seed) {
    if (!this.#load()) { this.#s = seed(); this.#save() }
    return structuredClone(this.#s)
  }
  async upsertRecord(r) {
    const s = this.#load(); const i = s.records.findIndex((x) => x.id === r.id)
    const rec = { ...r, id: r.id || uid(), updatedAt: new Date().toISOString() }
    this.#track('records', i >= 0 ? s.records[i] : null, rec)
    if (i >= 0) s.records[i] = rec; else s.records.push(rec)
    this.#save(); return structuredClone(rec)
  }
  async upsertRecords(list) { const out = []; for (const r of list) out.push(await this.upsertRecord(r)); return out }
  async deleteRecords(ids) {
    const s = this.#load()
    for (const r of s.records.filter((x) => ids.includes(x.id))) this.#track('records', r, null)
    s.records = s.records.filter((x) => !ids.includes(x.id)); this.#save()
  }
  async setTarget(key, t) { const s = this.#load(); s.targets[key] = t; this.#save() }
  async setMemberTarget(m, key, t) { const s = this.#load(); s.memberTargets[m] ??= {}; if (t) s.memberTargets[m][key] = t; else delete s.memberTargets[m][key]; this.#save() }
  async upsertMember(m) { const s = this.#load(); const i = s.members.findIndex((x) => x.id === m.id); if (i >= 0) s.members[i] = m; else s.members.push(m); this.#save() }
  async removeMember(id) { const s = this.#load(); s.members = s.members.filter((m) => m.id !== id); this.#save() }
  async upsertEntity(name, active = true) { const s = this.#load(); s.entities = active ? [...new Set([...s.entities, name])] : s.entities.filter((e) => e !== name); this.#save() }
  async setSetting(k, v) { const s = this.#load(); s.settings[k] = v; this.#save() }
  async recentChanges() { return this.#log }
  async undoChange(id) {
    const c = this.#log.find((x) => x.id === id); if (!c || c.undone) return
    const s = this.#load()
    if (c.table_name === 'records') {
      const key = (c.after ?? c.before).id
      s.records = s.records.filter((x) => x.id !== key)
      if (c.before) s.records.push(c.before)
    }
    c.undone = true; this.#save()
  }
  async replaceAll(state) { this.#s = state; this.#save() }
  subscribe(onChange) {
    const h = (e) => { if (e.key === LS) { this.#s = null; onChange('*', null) } }
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }
}

const num = (v) => (v === null || v === undefined ? undefined : Number(v))

export const repo = supabase ? new CloudRepo() : new LocalRepo()
export { uid }
