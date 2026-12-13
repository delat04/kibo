// Report (WYSIWYG deck) state: period, live data, per-period doc (text overrides + options),
// frozen versions, share links and schedules.
//   cloud → report_docs / report_versions / report_shares / report_schedules (+ realtime on report_docs)
//   local → localStorage (demo mode, this browser only)
import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import DOMPurify from 'dompurify'
import { supabase } from '@/lib/supabase.js'
import { useData } from './data.js'
import { useAuth } from './auth.js'
import { useToasts } from './toasts.js'
import {
  reportPeriod, reportAnchors, buildReportData, reportSlides, reportSections, reportDigest, fromLegacyKey,
  migratePosts, normalizePost, postsNeedMigration,
} from '@/domain/report.js'

/* ── HTML hygiene (user + agent edits are rendered with v-html) ─────────── */
const PURIFY = { ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'br', 'p', 'div', 'span', 'ul', 'ol', 'li', 'h4', 'h5', 'a', 'mark', 'sup', 'sub'], ALLOWED_ATTR: ['class', 'href', 'target', 'rel'] }
export const sanitizeSectionHtml = (html) => DOMPurify.sanitize(String(html ?? ''), PURIFY)

/* ── localStorage adapter ─────────────────────────────────────────────── */
const LS = { docs: 'kibo:report:docs', versions: 'kibo:report:versions', shares: 'kibo:report:shares', schedules: 'kibo:report:schedules', prefs: 'kibo:report:prefs', legacy: 'kibo-kpi-studio:repedits' }
const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } }
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch (e) { console.warn('report storage', e); return false } }
const rid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
const token = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const docKey = (kind, pk) => `${kind}|${pk}`
const nowIso = () => new Date().toISOString()
const SCHED_DEFAULT = (kind) => ({ kind, day_of_month: 2, hour_utc: 6, enabled: false, last_run_at: null })

/** Legacy edits of the single-file app ({'month:2026-10': {skey: html}}) for one period. */
function legacyOverrides(kind, pk) {
  const all = lsGet(LS.legacy, {})
  for (const [k, v] of Object.entries(all)) { const p = fromLegacyKey(k); if (p && p.kind === kind && p.periodKey === pk && v && typeof v === 'object') return v }
  return null
}

const local = {
  async loadDoc(kind, pk) {
    const docs = lsGet(LS.docs, {}), d = docs[docKey(kind, pk)]
    if (d) return d
    const legacy = legacyOverrides(kind, pk)
    if (!legacy) return null
    const doc = { id: rid(), kind, period_key: pk, overrides: legacy, options: {}, updated_at: nowIso() }
    docs[docKey(kind, pk)] = doc; lsSet(LS.docs, docs)
    return doc
  },
  async saveDoc(kind, pk, changes, { replaceAll = false, options } = {}) {
    const docs = lsGet(LS.docs, {}), cur = docs[docKey(kind, pk)] ?? { id: rid(), kind, period_key: pk, overrides: {}, options: {} }
    const overrides = replaceAll ? {} : { ...cur.overrides }
    for (const [k, v] of Object.entries(changes)) { if (v == null) delete overrides[k]; else overrides[k] = v }
    const doc = { ...cur, overrides, options: options !== undefined ? options : cur.options, updated_at: nowIso() }
    docs[docKey(kind, pk)] = doc
    if (!lsSet(LS.docs, docs)) throw new Error('Stockage local plein : supprimez des captures de posts ou des versions.')
    return doc
  },
  async saveVersion(doc, label, snapshot, status, source) {
    const all = lsGet(LS.versions, []), mine = all.filter((v) => v.doc_id === doc.id)
    const v = { id: rid(), doc_id: doc.id, doc_key: docKey(doc.kind, doc.period_key), version: mine.reduce((m, x) => Math.max(m, x.version), 0) + 1, label: label || '', status, source, overrides: doc.overrides, options: doc.options, snapshot, created_at: nowIso(), created_by: null }
    all.push(v)
    if (!lsSet(LS.versions, all)) throw new Error('Stockage local plein.')
    return v
  },
  async listVersions(doc) { return lsGet(LS.versions, []).filter((v) => v.doc_id === doc.id).sort((a, b) => b.version - a.version).map(({ snapshot, overrides, options, ...rest }) => rest) },
  async getVersion(id) { return lsGet(LS.versions, []).find((v) => v.id === id) ?? null },
  async createShare(versionId, expiresAt) {
    const all = lsGet(LS.shares, []), s = { token: token(), version_id: versionId, expires_at: expiresAt, revoked_at: null, views: 0, created_at: nowIso() }
    all.push(s); lsSet(LS.shares, all); return s
  },
  async revokeShare(tok) { lsSet(LS.shares, lsGet(LS.shares, []).map((s) => (s.token === tok ? { ...s, revoked_at: nowIso() } : s))) },
  async listShares(doc) {
    const vs = new Map(lsGet(LS.versions, []).filter((v) => v.doc_id === doc.id).map((v) => [v.id, v]))
    return lsGet(LS.shares, []).filter((s) => vs.has(s.version_id)).map((s) => ({ ...s, version: vs.get(s.version_id).version, version_label: vs.get(s.version_id).label })).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  },
  async getSchedules() { return lsGet(LS.schedules, []) },
  async setSchedule(s) { const all = lsGet(LS.schedules, []).filter((x) => x.kind !== s.kind); all.push(s); lsSet(LS.schedules, all); return s },
}

/* ── Supabase adapter ─────────────────────────────────────────────────── */
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data }
const cloud = {
  async loadDoc(kind, pk) {
    return must(await supabase.from('report_docs').select('*').eq('kind', kind).eq('period_key', pk).maybeSingle())
  },
  /** Merges `changes` into the latest server overrides (so concurrent agent edits on other keys survive). */
  async saveDoc(kind, pk, changes, { replaceAll = false, options } = {}) {
    const row = must(await supabase.from('report_docs').select('id, overrides, options').eq('kind', kind).eq('period_key', pk).maybeSingle())
    const overrides = replaceAll ? {} : { ...(row?.overrides ?? {}) }
    for (const [k, v] of Object.entries(changes)) { if (v == null) delete overrides[k]; else overrides[k] = v }
    const payload = { kind, period_key: pk, overrides, options: options !== undefined ? options : (row?.options ?? {}) }
    return must(await supabase.from('report_docs').upsert(payload, { onConflict: 'kind,period_key' }).select().single())
  },
  async saveVersion(doc, label, snapshot, status, source) {
    return must(await supabase.rpc('report_save_version', { p_doc: doc.id, p_label: label || '', p_snapshot: snapshot, p_status: status, p_source: source }))
  },
  async listVersions(doc) {
    return must(await supabase.from('report_versions').select('id, doc_id, version, label, status, source, created_at, created_by').eq('doc_id', doc.id).order('version', { ascending: false }))
  },
  async getVersion(id) { return must(await supabase.from('report_versions').select('*').eq('id', id).maybeSingle()) },
  async createShare(versionId, expiresAt) {
    return must(await supabase.from('report_shares').insert({ version_id: versionId, expires_at: expiresAt }).select().single())
  },
  async revokeShare(tok) { must(await supabase.from('report_shares').update({ revoked_at: nowIso() }).eq('token', tok)) },
  async listShares(doc) {
    const rows = must(await supabase.from('report_shares').select('token, version_id, expires_at, revoked_at, views, created_at, report_versions!inner(version, label, doc_id)').eq('report_versions.doc_id', doc.id).order('created_at', { ascending: false }))
    return rows.map(({ report_versions: v, ...s }) => ({ ...s, version: v?.version, version_label: v?.label ?? '' }))
  },
  async getSchedules() { return must(await supabase.from('report_schedules').select('*')) },
  async setSchedule(s) { return must(await supabase.from('report_schedules').upsert(s, { onConflict: 'kind' }).select().single()) },
}

const api = () => (supabase ? cloud : local)

/** Absolute public URL of a share token (route /s/:token). */
export const shareUrl = (tok) => new URL(`/s/${encodeURIComponent(tok)}`, globalThis.location?.origin ?? 'http://localhost').href

/**
 * Public read-only fetch for /s/:token (anon in cloud mode).
 * @returns {Promise<{kind, period_key, version, label, created_at, overrides, options, snapshot, company}|null>}
 */
export async function fetchSharedReport(tok) {
  if (supabase) return must(await supabase.rpc('get_shared_report', { p_token: tok }))
  const s = lsGet(LS.shares, []).find((x) => x.token === tok)
  if (!s || s.revoked_at || (s.expires_at && new Date(s.expires_at) < new Date())) return null
  const v = lsGet(LS.versions, []).find((x) => x.id === s.version_id)
  if (!v) return null
  lsSet(LS.shares, lsGet(LS.shares, []).map((x) => (x.token === tok ? { ...x, views: (x.views || 0) + 1 } : x)))
  const [kind, period_key] = v.doc_key.split('|')
  return { kind, period_key, version: v.version, label: v.label, created_at: v.created_at, overrides: v.overrides, options: v.options, snapshot: v.snapshot, company: v.snapshot?.company ?? null }
}

/* ── Store ─────────────────────────────────────────────────────────────── */
export const useReport = defineStore('report', () => {
  const dataStore = useData()
  const auth = useAuth()
  const toasts = useToasts()

  const prefs = lsGet(LS.prefs, {})
  const kind = ref(['month', 'quarter', 'year'].includes(prefs.kind) ? prefs.kind : 'month')
  /** Anchor month 'YYYY-MM' chosen in the selector; null = latest month with data. */
  const anchor = ref(typeof prefs.anchor === 'string' ? prefs.anchor : null)

  const period = computed(() => reportPeriod(kind.value, anchor.value || dataStore.months.at(-1) || undefined))
  const periodKey = computed(() => period.value.periodKey)
  const anchors = computed(() => reportAnchors(dataStore.months, kind.value, { anchor: period.value.anchor }))

  /** Live report data — recomputed whenever platform data changes. */
  const data = computed(() => buildReportData({
    records: dataStore.records, members: dataStore.members, entities: dataStore.entities, networks: dataStore.networks,
    targetCtx: dataStore.targetCtx, settings: dataStore.settings, derive: dataStore.derive,
  }, kind.value, periodKey.value))

  const doc = ref({ id: null, kind: kind.value, period_key: periodKey.value, overrides: {}, options: {}, updated_at: null })
  const docLoading = ref(false)
  const saving = ref(0)
  const pending = ref(false)
  const savedAt = ref(null)
  const remoteEdit = ref(null)        // {at, via:'agent'|'user'} last change received through realtime
  const remoteRev = ref(0)            // bumps on every remote merge (editors re-sync when not focused)
  const viewing = ref(null)           // frozen version shown read-only
  const versions = ref([])
  const shares = ref([])
  const schedules = ref([])

  const canWrite = computed(() => auth.can('report.write'))
  const canPublish = computed(() => auth.can('report.publish'))
  const canSchedule = computed(() => auth.can('report.schedule'))
  const readOnly = computed(() => !!viewing.value || !canWrite.value)

  /** What the deck renders: the live doc, or the frozen version being viewed. */
  const deck = computed(() => {
    const v = viewing.value
    const d = v ? v.snapshot : data.value, options = (v ? v.options : doc.value.options) || {}
    return { data: d, overrides: (v ? v.overrides : doc.value.overrides) || {}, options, slides: reportSlides(d, options) }
  })
  const slides = computed(() => deck.value.slides)
  const sections = computed(() => reportSections(data.value, doc.value.options || {}))
  const digest = computed(() => reportDigest(deck.value.data))
  const sectionHtml = (key, fallback = '') => {
    const o = deck.value.overrides
    return o[key] != null ? o[key] : fallback
  }

  /* ── doc loading / saving ── */
  let dirty = {}                      // key → html | null (pending changes for `pendingFor`)
  let dirtyOptions = false
  let resetPending = false
  let pendingFor = null               // {kind, pk}
  let timer = null
  let loadTok = 0

  async function loadDoc() {
    const k = kind.value, pk = periodKey.value, tok = ++loadTok
    docLoading.value = true
    try {
      const row = await api().loadDoc(k, pk)
      if (tok !== loadTok) return
      doc.value = row ? { ...row, overrides: row.overrides ?? {}, options: row.options ?? {} } : { id: null, kind: k, period_key: pk, overrides: {}, options: {}, updated_at: null }
      versions.value = []; shares.value = []
      migratePostsIfNeeded()
    } catch (e) {
      if (tok === loadTok) toasts.push({ tone: 'bad', title: 'Rapport indisponible', body: e.message })
    } finally { if (tok === loadTok) docLoading.value = false }
  }

  function schedule() {
    pendingFor ??= { kind: doc.value.kind ?? kind.value, pk: doc.value.period_key ?? periodKey.value }
    pending.value = true
    clearTimeout(timer)
    timer = setTimeout(flush, 900)
  }

  /** Writes pending changes now (also called before a period switch / version save). */
  async function flush() {
    clearTimeout(timer); timer = null
    if (!pendingFor) { pending.value = false; return }
    const target = pendingFor, changes = dirty, withOptions = dirtyOptions, replaceAll = resetPending
    const options = withOptions ? doc.value.options : undefined
    pendingFor = null; dirty = {}; dirtyOptions = false; resetPending = false
    saving.value++
    try {
      const row = await api().saveDoc(target.kind, target.pk, changes, { replaceAll, options })
      if (doc.value.kind === target.kind && doc.value.period_key === target.pk) doc.value = { ...doc.value, id: row.id, updated_at: row.updated_at }
      savedAt.value = new Date()
    } catch (e) {
      toasts.push({ tone: 'bad', title: 'Texte non enregistré', body: e.message })
    } finally {
      saving.value--
      pending.value = !!pendingFor
    }
  }

  function ensureWritable() {
    if (viewing.value) { toasts.push({ tone: 'warn', title: 'Version en lecture seule', body: 'Revenez au rapport en cours pour modifier les textes.' }); return false }
    if (!canWrite.value) { toasts.push({ tone: 'warn', title: 'Droits insuffisants', body: 'La modification du rapport nécessite la permission report.write.' }); return false }
    return true
  }

  /** Sets (html) or clears (null) the text override of a section. Saved with a debounce. */
  function setSection(key, html) {
    if (!ensureWritable()) return
    const clean = html == null ? null : sanitizeSectionHtml(html)
    const o = { ...doc.value.overrides }
    if (clean == null) delete o[key]; else o[key] = clean
    doc.value = { ...doc.value, overrides: o }
    dirty[key] = clean
    schedule()
  }

  /** Back to the generated texts for the current period. */
  async function resetSections() {
    if (!ensureWritable()) return
    doc.value = { ...doc.value, overrides: {} }
    dirty = {}; resetPending = true
    schedule(); await flush()
    remoteRev.value++
    toasts.push({ tone: 'ok', title: 'Textes réinitialisés', body: 'Les analyses sont de nouveau générées depuis les données.' })
  }

  /** Merges a patch into doc.options (posts, hiddenSlides…). */
  function setOptions(patch) {
    if (!ensureWritable()) return
    doc.value = { ...doc.value, options: { ...(doc.value.options || {}), ...patch } }
    dirtyOptions = true
    schedule()
  }

  /* ── best posts (options.posts) — also the API of the agent integration ── */
  /** Current posts, normalised, in display order (legacy lists migrated: ranked, with stable ids). */
  const postsList = () => migratePosts(doc.value.options?.posts ?? [], !!doc.value.options?.postsOrdered)
  /** Canonical + sanitised post (title/text are rendered as HTML on the slides). */
  const cleanPost = (p) => {
    const n = normalizePost(p)
    return { ...n, title: n.title ? sanitizeSectionHtml(n.title) : '', text: n.text ? sanitizeSectionHtml(n.text) : '' }
  }
  const writePosts = (list) => setOptions({ posts: list, postsOrdered: true })
  const clampIndex = (i, len) => (Number.isFinite(+i) ? Math.min(len, Math.max(0, Math.trunc(+i))) : len)

  /** Merges `patch` into post `id` (title, text, metrics, network, entity, img…). @returns {boolean} */
  function updatePost(id, patch = {}) {
    if (!ensureWritable()) return false
    const list = postsList(), i = list.findIndex((p) => p.id === id)
    if (i < 0) return false
    const { id: _ignored, ...rest } = patch || {}
    // normalizePost derives the platform from the network, so a new network moves the post to that network's slides.
    list[i] = cleanPost({ ...list[i], ...rest, platform: rest.platform || list[i].platform, id, updatedAt: Date.now() })
    writePosts(list)
    return true
  }
  /** Inserts a post (at `atIndex` of options.posts, default: last). @returns {string|null} the new post id */
  function addPost(post = {}, atIndex) {
    if (!ensureWritable()) return null
    const list = postsList()
    let id = typeof post?.id === 'string' && post.id ? post.id : rid()
    if (list.some((p) => p.id === id)) id = rid()
    const p = cleanPost({ entity: dataStore.entities[0] ?? '', ...(post || {}), id, updatedAt: Date.now() })
    list.splice(clampIndex(atIndex, list.length), 0, p)
    writePosts(list)
    return id
  }
  /** @returns {boolean} */
  function removePost(id) {
    if (!ensureWritable()) return false
    const list = postsList(), next = list.filter((p) => p.id !== id)
    if (next.length === list.length) return false
    writePosts(next)
    return true
  }
  /** Moves post `id` so that it ends at index `toIndex` of options.posts (slides follow this order). @returns {boolean} */
  function movePost(id, toIndex) {
    if (!ensureWritable()) return false
    const list = postsList(), i = list.findIndex((p) => p.id === id)
    if (i < 0) return false
    const [p] = list.splice(i, 1), j = clampIndex(toIndex, list.length)
    if (j === i) return true
    list.splice(j, 0, p)
    writePosts(list)
    return true
  }
  /** Keyboard move: swaps with the previous (-1) / next (+1) post of the same platform (across slides). */
  function shiftPost(id, delta) {
    const list = postsList(), i = list.findIndex((p) => p.id === id)
    if (i < 0) return false
    const pf = list[i].platform
    let j = i
    do { j += delta < 0 ? -1 : 1 } while (j >= 0 && j < list.length && list[j].platform !== pf)
    if (j < 0 || j >= list.length) return false
    return movePost(id, j)
  }
  /** Drag and drop: puts post `id` before/after post `refId`; adopts the target's network when it lands on another platform. */
  function dropPost(id, refId, after = false) {
    if (id === refId) return false
    const list = postsList(), src = list.find((p) => p.id === id), ref = list.find((p) => p.id === refId)
    if (!src || !ref) return false
    if (src.platform !== ref.platform && !updatePost(id, { network: ref.network, platform: ref.platform })) return false
    const rest = list.filter((p) => p.id !== id)
    return movePost(id, rest.findIndex((p) => p.id === refId) + (after ? 1 : 0))
  }
  /** Moves the photo (and its framing) of post `id` to post `refId`; the target's photo goes back to `id` (swap). */
  function swapPostImages(id, refId) {
    if (!ensureWritable() || id === refId) return false
    const list = postsList(), a = list.findIndex((p) => p.id === id), b = list.findIndex((p) => p.id === refId)
    if (a < 0 || b < 0 || !list[a].img) return false
    const A = list[a], B = list[b], now = Date.now()
    list[a] = cleanPost({ ...A, img: B.img, imgPos: B.imgPos, updatedAt: now })
    list[b] = cleanPost({ ...B, img: A.img, imgPos: A.imgPos, updatedAt: now })
    writePosts(list)
    return true
  }
  /** Free layout: sets the box ({x,y,w,h} in slide px, or null = back to the grid) of several posts in one write. */
  function setPostBoxes(map = {}) {
    if (!ensureWritable()) return false
    const list = postsList(), now = Date.now()
    let changed = false
    for (let i = 0; i < list.length; i++) {
      if (!(list[i].id in map)) continue
      list[i] = cleanPost({ ...list[i], box: map[list[i].id], updatedAt: now })
      changed = true
    }
    if (changed) writePosts(list)
    return changed
  }
  /** Persists the migration of legacy posts (stable ids, explicit order) once, when the user may write. */
  function migratePostsIfNeeded() {
    if (viewing.value || !canWrite.value || !postsNeedMigration(doc.value.options)) return
    writePosts(postsList().map(cleanPost))
  }

  async function ensureDoc() {
    await flush()
    if (doc.value.id) return doc.value
    const row = await api().saveDoc(kind.value, periodKey.value, {}, { options: doc.value.options || {} })
    doc.value = { ...doc.value, id: row.id, updated_at: row.updated_at }
    return doc.value
  }

  /* ── versions ── */
  async function saveVersion(label = '', status = 'final', source = 'manual') {
    if (!canWrite.value) { ensureWritable(); return null }
    try {
      const d = await ensureDoc()
      const snapshot = JSON.parse(JSON.stringify({ ...data.value, frozenAt: nowIso() }))
      const v = await api().saveVersion(d, label, snapshot, status, source)
      toasts.push({ tone: 'ok', title: `Version ${v.version} enregistrée`, body: label || (status === 'draft' ? 'Brouillon' : 'Version finale') })
      await listVersions()
      return v
    } catch (e) { toasts.push({ tone: 'bad', title: 'Version non enregistrée', body: e.message }); return null }
  }
  async function listVersions() {
    if (!doc.value.id) { versions.value = []; return [] }
    try { versions.value = await api().listVersions(doc.value) } catch (e) { toasts.push({ tone: 'bad', title: 'Versions indisponibles', body: e.message }) }
    return versions.value
  }
  /** Shows a frozen version (snapshot + its texts) read-only. */
  async function loadVersion(id) {
    try {
      const v = await api().getVersion(id)
      if (!v) throw new Error('Version introuvable.')
      await flush()
      viewing.value = { ...v, overrides: v.overrides ?? {}, options: v.options ?? {} }
      return viewing.value
    } catch (e) { toasts.push({ tone: 'bad', title: 'Version indisponible', body: e.message }); return null }
  }
  const closeVersion = () => { viewing.value = null }
  /** Restores the texts and options of a version into the live doc (data stays live). */
  async function restoreVersion(id) {
    viewing.value = null
    if (!ensureWritable()) return false
    try {
      const v = await api().getVersion(id)
      if (!v) throw new Error('Version introuvable.')
      doc.value = { ...doc.value, overrides: { ...(v.overrides ?? {}) }, options: { ...(v.options ?? {}) } }
      dirty = { ...(v.overrides ?? {}) }; resetPending = true; dirtyOptions = true
      schedule(); await flush()
      remoteRev.value++
      toasts.push({ tone: 'ok', title: `Version ${v.version} restaurée`, body: 'Les textes de cette version remplacent les textes en cours.' })
      return true
    } catch (e) { toasts.push({ tone: 'bad', title: 'Restauration impossible', body: e.message }); return false }
  }

  /* ── shares ── */
  async function createShare(versionId, days = 30) {
    if (!canPublish.value) { toasts.push({ tone: 'warn', title: 'Droits insuffisants', body: 'Le partage nécessite la permission report.publish.' }); return null }
    try {
      const expiresAt = days ? new Date(Date.now() + days * 86400000).toISOString() : null
      const s = await api().createShare(versionId, expiresAt)
      await listShares()
      return { ...s, url: shareUrl(s.token) }
    } catch (e) { toasts.push({ tone: 'bad', title: 'Lien non créé', body: e.message }); return null }
  }
  async function revokeShare(tok) {
    if (!canPublish.value) return false
    try { await api().revokeShare(tok); await listShares(); toasts.push({ tone: 'ok', title: 'Lien révoqué' }); return true } catch (e) { toasts.push({ tone: 'bad', title: 'Révocation impossible', body: e.message }); return false }
  }
  async function listShares() {
    if (!doc.value.id) { shares.value = []; return [] }
    try { shares.value = (await api().listShares(doc.value)).map((s) => ({ ...s, url: shareUrl(s.token) })) } catch (e) { toasts.push({ tone: 'bad', title: 'Liens indisponibles', body: e.message }) }
    return shares.value
  }

  /* ── schedules ── */
  async function getSchedules() {
    try {
      const rows = await api().getSchedules()
      schedules.value = ['month', 'quarter', 'year'].map((k) => ({ ...SCHED_DEFAULT(k), ...(rows.find((r) => r.kind === k) ?? {}) }))
    } catch (e) { toasts.push({ tone: 'bad', title: 'Planification indisponible', body: e.message }) }
    return schedules.value
  }
  async function setSchedule({ kind: k, day_of_month, hour_utc, enabled }) {
    if (!canSchedule.value) { toasts.push({ tone: 'warn', title: 'Droits insuffisants', body: 'La planification nécessite la permission report.schedule.' }); return null }
    try {
      const row = await api().setSchedule({ kind: k, day_of_month: Math.min(28, Math.max(1, +day_of_month || 1)), hour_utc: Math.min(23, Math.max(0, +hour_utc || 0)), enabled: !!enabled })
      schedules.value = schedules.value.map((s) => (s.kind === k ? { ...s, ...row } : s))
      return row
    } catch (e) { toasts.push({ tone: 'bad', title: 'Planification non enregistrée', body: e.message }); return null }
  }

  /* ── period ── */
  function setKind(k) { if (['month', 'quarter', 'year'].includes(k)) kind.value = k }
  function setAnchor(m) { anchor.value = m || null }
  watch([kind, anchor], () => lsSet(LS.prefs, { kind: kind.value, anchor: anchor.value }))

  /* ── realtime / lifecycle ── */
  let users = 0, channel = null, stopWatch = null, onStorage = null
  function mergeRemote(row) {
    if (!row || row.kind !== doc.value.kind || row.period_key !== doc.value.period_key) return
    const o = { ...(row.overrides ?? {}) }
    for (const [k, v] of Object.entries(dirty)) { if (v == null) delete o[k]; else o[k] = v }
    const same = JSON.stringify(o) === JSON.stringify(doc.value.overrides) && JSON.stringify(row.options ?? {}) === JSON.stringify(doc.value.options ?? {})
    doc.value = { ...doc.value, id: row.id, overrides: o, options: dirtyOptions ? doc.value.options : (row.options ?? {}), updated_at: row.updated_at }
    if (!same) { remoteRev.value++; remoteEdit.value = { at: Date.now(), via: row.updated_via ? 'agent' : 'user' } }
  }
  /** Call from the report page on mount; pairs with stop(). Loads the doc and subscribes to live edits. */
  async function start() {
    if (users++ > 0) return
    stopWatch = watch(() => kind.value + '|' + periodKey.value, async () => { viewing.value = null; await flush(); await loadDoc() })
    if (supabase) {
      channel = supabase.channel('report-docs-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'report_docs' }, (p) => mergeRemote(p.new))
        .subscribe()
    } else if (typeof window !== 'undefined') {
      onStorage = (e) => { if (e.key === LS.docs) { const d = lsGet(LS.docs, {})[docKey(doc.value.kind, doc.value.period_key)]; if (d) mergeRemote(d) } }
      window.addEventListener('storage', onStorage)
    }
    await loadDoc()
  }
  async function stop() {
    if (--users > 0) return
    users = 0
    await flush()
    stopWatch?.(); stopWatch = null
    if (channel) { supabase.removeChannel(channel); channel = null }
    if (onStorage) { window.removeEventListener('storage', onStorage); onStorage = null }
    viewing.value = null
  }

  return {
    // state
    kind, anchor, period, periodKey, anchors, data, doc, docLoading, saving, pending, savedAt, remoteEdit, remoteRev,
    viewing, versions, shares, schedules,
    // derived
    canWrite, canPublish, canSchedule, readOnly, deck, slides, sections, digest, sectionHtml,
    // actions
    setKind, setAnchor, start, stop, loadDoc, flush,
    setSection, resetSections, setOptions,
    updatePost, addPost, removePost, movePost, shiftPost, dropPost, swapPostImages, setPostBoxes,
    saveVersion, listVersions, loadVersion, closeVersion, restoreVersion,
    createShare, revokeShare, listShares,
    getSchedules, setSchedule,
  }
})
